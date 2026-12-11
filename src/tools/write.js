import { z } from 'zod';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import { accountId, objectId, minorUnits, statusEnum, writeTool, UserError } from './common.js';

const OBJECTIVES = ['OUTCOME_AWARENESS', 'OUTCOME_TRAFFIC', 'OUTCOME_ENGAGEMENT', 'OUTCOME_LEADS', 'OUTCOME_APP_PROMOTION', 'OUTCOME_SALES'];

const SPECIAL_AD_CATEGORIES = ['FINANCIAL_PRODUCTS_SERVICES', 'CREDIT', 'EMPLOYMENT', 'HOUSING', 'ISSUES_ELECTIONS_POLITICS', 'ONLINE_GAMBLING_AND_GAMING'];

const BID_STRATEGIES = ['LOWEST_COST_WITHOUT_CAP', 'LOWEST_COST_WITH_BID_CAP', 'COST_CAP', 'LOWEST_COST_WITH_MIN_ROAS'];

const OPTIMIZATION_GOALS = [
  'REACH', 'IMPRESSIONS', 'AD_RECALL_LIFT', 'LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'POST_ENGAGEMENT', 'PAGE_LIKES',
  'THRUPLAY', 'TWO_SECOND_CONTINUOUS_VIDEO_VIEWS', 'LEAD_GENERATION', 'QUALITY_LEAD', 'CONVERSATIONS',
  'OFFSITE_CONVERSIONS', 'VALUE', 'APP_INSTALLS'
];

const CONVERSION_EVENTS = [
  'PURCHASE', 'LEAD', 'COMPLETE_REGISTRATION', 'ADD_TO_CART', 'INITIATED_CHECKOUT', 'ADD_PAYMENT_INFO',
  'CONTENT_VIEW', 'SEARCH', 'SUBSCRIBE', 'START_TRIAL', 'CONTACT', 'SCHEDULE', 'SUBMIT_APPLICATION', 'OTHER'
];

const CTA_TYPES = [
  'LEARN_MORE', 'SHOP_NOW', 'SIGN_UP', 'BOOK_TRAVEL', 'BOOK_NOW', 'CONTACT_US', 'DOWNLOAD', 'GET_OFFER', 'GET_QUOTE',
  'APPLY_NOW', 'SUBSCRIBE', 'ORDER_NOW', 'WHATSAPP_MESSAGE', 'MESSAGE_PAGE', 'CALL_NOW', 'WATCH_MORE', 'NO_BUTTON'
];

const isoTime = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'must be an ISO 8601 date-time, e.g. 2026-06-01T00:00:00+0530');

function budgetParams({ daily_budget, lifetime_budget }, { required }) {
  if (daily_budget && lifetime_budget) throw new UserError('Provide daily_budget or lifetime_budget, not both.');
  if (required && !daily_budget && !lifetime_budget) throw new UserError('Provide daily_budget or lifetime_budget.');
  const p = {};
  if (daily_budget) p.daily_budget = daily_budget;
  if (lifetime_budget) p.lifetime_budget = lifetime_budget;
  return p;
}

// Blocks fetching from localhost / private networks when the server downloads an image URL.
function isPrivateAddress(ip) {
  if (ip.includes(':')) {
    const l = ip.toLowerCase();
    if (l.startsWith('::ffff:')) return isPrivateAddress(l.slice(7));
    return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

export async function assertPublicHttpsUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new UserError('image_url is not a valid URL.'); }
  if (url.protocol !== 'https:') throw new UserError('image_url must use https.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addresses.length) throw new UserError(`Could not resolve ${host}.`);
  if (addresses.some(isPrivateAddress)) throw new UserError('image_url points to a private or local address.');
  return url;
}

export function registerWriteTools(server, ctx) {
  const { guard } = ctx;

  // ── Campaigns ────────────────────────────────────────────────────────────

  writeTool(server, ctx, 'update_campaign_status', {
    description: 'Pause or activate a campaign.',
    inputSchema: { campaign_id: objectId('Campaign ID'), status: statusEnum }
  }, async ({ campaign_id, status }, w) => {
    await guard.object(campaign_id);
    return { campaign_id, status, result: await w.post(`/${campaign_id}`, { status }) };
  });

  writeTool(server, ctx, 'update_campaign_budget', {
    description: 'Change a campaign budget (only for campaigns using campaign-level budget / Advantage+ campaign budget).',
    inputSchema: {
      campaign_id: objectId('Campaign ID'),
      daily_budget: minorUnits('Daily budget').optional(),
      lifetime_budget: minorUnits('Lifetime budget').optional()
    }
  }, async ({ campaign_id, ...b }, w) => {
    await guard.object(campaign_id);
    const params = budgetParams(b, { required: true });
    return { campaign_id, updated: params, result: await w.post(`/${campaign_id}`, params) };
  });

  writeTool(server, ctx, 'create_campaign', {
    description: 'Create a campaign. Give a budget here for campaign-level budget (CBO); omit it to set budgets per ad set. Created PAUSED by default.',
    inputSchema: {
      ad_account_id: accountId,
      name: z.string().min(1).max(400),
      objective: z.enum(OBJECTIVES),
      status: statusEnum.default('PAUSED'),
      daily_budget: minorUnits('Campaign daily budget (CBO)').optional(),
      lifetime_budget: minorUnits('Campaign lifetime budget (CBO)').optional(),
      bid_strategy: z.enum(BID_STRATEGIES).optional().describe('Only with a campaign budget.'),
      special_ad_categories: z.array(z.enum(SPECIAL_AD_CATEGORIES)).default([])
        .describe('Required declaration for credit/finance, employment, housing, politics, gambling ads. Empty if none.'),
      special_ad_category_country: z.array(z.string().length(2)).optional().describe('Countries for special ad categories, e.g. ["IN"].'),
      adset_budget_sharing: z.boolean().default(false)
        .describe('Without a campaign budget: let ad sets share up to 20% of budget with each other.'),
      start_time: isoTime.optional(),
      stop_time: isoTime.optional()
    }
  }, async (a, w) => {
    const acc = await guard.account(a.ad_account_id);
    const budget = budgetParams(a, { required: false });
    const cbo = Object.keys(budget).length > 0;
    if (a.bid_strategy && !cbo) throw new UserError('bid_strategy on the campaign requires a campaign budget; set it on the ad set instead.');
    const params = {
      name: a.name,
      objective: a.objective,
      status: a.status,
      special_ad_categories: a.special_ad_categories,
      special_ad_category_country: a.special_ad_category_country,
      ...budget,
      bid_strategy: a.bid_strategy,
      start_time: a.start_time,
      stop_time: a.stop_time
    };
    if (!cbo) params.is_adset_budget_sharing_enabled = a.adset_budget_sharing;
    const result = await w.post(`/${acc}/campaigns`, params);
    return { campaign_id: result.id, budget_mode: cbo ? 'campaign (CBO)' : 'ad set', result };
  });

  writeTool(server, ctx, 'delete_campaign', {
    description: 'Archive (default, reversible view-only) or permanently delete a campaign and everything in it. ' +
      'Requires confirm=true. Always ask the user before calling this.',
    destructive: true,
    inputSchema: {
      campaign_id: objectId('Campaign ID'),
      mode: z.enum(['archive', 'delete']).default('archive'),
      confirm: z.literal(true).describe('Must be true. Set only after the user explicitly confirmed.')
    }
  }, async ({ campaign_id, mode }, w) => {
    await guard.object(campaign_id);
    const status = mode === 'delete' ? 'DELETED' : 'ARCHIVED';
    return { campaign_id, status, result: await w.post(`/${campaign_id}`, { status }) };
  });

  // ── Ad sets ──────────────────────────────────────────────────────────────

  writeTool(server, ctx, 'update_adset_status', {
    description: 'Pause or activate an ad set.',
    inputSchema: { adset_id: objectId('Ad set ID'), status: statusEnum }
  }, async ({ adset_id, status }, w) => {
    await guard.object(adset_id);
    return { adset_id, status, result: await w.post(`/${adset_id}`, { status }) };
  });

  writeTool(server, ctx, 'update_adset_budget', {
    description: 'Change an ad set budget and/or bid (only for ad sets with their own budget, i.e. not CBO).',
    inputSchema: {
      adset_id: objectId('Ad set ID'),
      daily_budget: minorUnits('Daily budget').optional(),
      lifetime_budget: minorUnits('Lifetime budget').optional(),
      bid_amount: minorUnits('Bid cap / cost cap').optional()
    }
  }, async ({ adset_id, bid_amount, ...b }, w) => {
    await guard.object(adset_id);
    const params = budgetParams(b, { required: !bid_amount });
    if (bid_amount) params.bid_amount = bid_amount;
    return { adset_id, updated: params, result: await w.post(`/${adset_id}`, params) };
  });

  writeTool(server, ctx, 'update_adset_schedule', {
    description: 'Change the start and/or end time of an ad set.',
    inputSchema: { adset_id: objectId('Ad set ID'), start_time: isoTime.optional(), end_time: isoTime.optional() }
  }, async ({ adset_id, start_time, end_time }, w) => {
    await guard.object(adset_id);
    if (!start_time && !end_time) throw new UserError('Provide start_time or end_time.');
    if (start_time && end_time && Date.parse(end_time) <= Date.parse(start_time)) throw new UserError('end_time must be after start_time.');
    const params = { start_time, end_time };
    return { adset_id, updated: params, result: await w.post(`/${adset_id}`, params) };
  });

  writeTool(server, ctx, 'create_adset', {
    description: 'Create an ad set. Omit budgets when the campaign uses campaign budget (CBO). ' +
      'Sales/website-conversion ad sets need pixel_id + conversion_event; Leads and engagement ad sets usually need page_id. ' +
      'Use search_targeting for interest and city/region IDs. Created PAUSED by default.',
    inputSchema: {
      ad_account_id: accountId,
      campaign_id: objectId('Campaign ID'),
      name: z.string().min(1).max(400),
      optimization_goal: z.enum(OPTIMIZATION_GOALS),
      billing_event: z.enum(['IMPRESSIONS', 'LINK_CLICKS', 'THRUPLAY']).default('IMPRESSIONS'),
      destination_type: z.enum(['WEBSITE', 'APP', 'MESSENGER', 'WHATSAPP', 'INSTAGRAM_DIRECT', 'ON_AD', 'ON_POST', 'ON_PAGE', 'PHONE_CALL']).optional(),
      daily_budget: minorUnits('Daily budget').optional(),
      lifetime_budget: minorUnits('Lifetime budget (requires end_time)').optional(),
      bid_strategy: z.enum(BID_STRATEGIES).optional().describe('Defaults to Meta\'s LOWEST_COST_WITHOUT_CAP.'),
      bid_amount: minorUnits('Bid cap or cost cap (needed for LOWEST_COST_WITH_BID_CAP / COST_CAP)').optional(),
      min_roas: z.number().positive().optional().describe('Minimum ROAS for LOWEST_COST_WITH_MIN_ROAS, e.g. 2.5 = 250%.'),
      pixel_id: objectId('Pixel ID').optional(),
      conversion_event: z.enum(CONVERSION_EVENTS).optional(),
      page_id: objectId('Facebook Page ID').optional(),
      countries: z.array(z.string().length(2)).optional().describe('2-letter country codes, e.g. ["IN"].'),
      regions: z.array(z.string()).optional().describe('Region keys from search_targeting.'),
      cities: z.array(z.object({ key: z.string(), radius: z.number().int().min(1).max(80).optional() })).optional()
        .describe('City keys from search_targeting, optional radius in km.'),
      age_min: z.number().int().min(13).max(65).default(18),
      age_max: z.number().int().min(13).max(65).default(65),
      genders: z.array(z.union([z.literal(1), z.literal(2)])).optional().describe('1 = male, 2 = female. Omit for all.'),
      interests: z.array(z.object({ id: z.string(), name: z.string().optional() })).optional().describe('From search_targeting.'),
      custom_audience_ids: z.array(objectId('Audience ID')).optional(),
      excluded_custom_audience_ids: z.array(objectId('Audience ID')).optional(),
      publisher_platforms: z.array(z.enum(['facebook', 'instagram', 'audience_network', 'messenger', 'threads'])).optional()
        .describe('Omit for Advantage+ placements (recommended).'),
      advantage_audience: z.boolean().default(false)
        .describe('Let Meta expand beyond your targeting (Advantage+ audience). Meta may require age_max=65 when on.'),
      targeting_override: z.record(z.string(), z.any()).optional()
        .describe('Advanced: raw targeting keys merged over the generated spec.'),
      status: statusEnum.default('PAUSED'),
      start_time: isoTime.optional(),
      end_time: isoTime.optional()
    }
  }, async (a, w) => {
    const acc = await guard.account(a.ad_account_id);
    await guard.object(a.campaign_id);

    const budget = budgetParams(a, { required: false });
    if (a.lifetime_budget && !a.end_time) throw new UserError('lifetime_budget requires end_time.');
    if (a.age_min > a.age_max) throw new UserError('age_min must be <= age_max.');
    if (['LOWEST_COST_WITH_BID_CAP', 'COST_CAP'].includes(a.bid_strategy) && !a.bid_amount) {
      throw new UserError(`${a.bid_strategy} requires bid_amount.`);
    }
    if (a.bid_amount && !['LOWEST_COST_WITH_BID_CAP', 'COST_CAP'].includes(a.bid_strategy)) {
      throw new UserError('bid_amount needs bid_strategy LOWEST_COST_WITH_BID_CAP or COST_CAP.');
    }
    if (a.bid_strategy === 'LOWEST_COST_WITH_MIN_ROAS' && !a.min_roas) throw new UserError('LOWEST_COST_WITH_MIN_ROAS requires min_roas.');
    if (['OFFSITE_CONVERSIONS', 'VALUE'].includes(a.optimization_goal) && !(a.pixel_id && a.conversion_event)) {
      throw new UserError(`${a.optimization_goal} needs pixel_id and conversion_event (use get_pixels).`);
    }
    if (!a.countries?.length && !a.regions?.length && !a.cities?.length && !a.targeting_override?.geo_locations) {
      throw new UserError('Provide at least one location: countries, regions or cities.');
    }

    const geo = {};
    if (a.countries?.length) geo.countries = a.countries.map((c) => c.toUpperCase());
    if (a.regions?.length) geo.regions = a.regions.map((key) => ({ key }));
    if (a.cities?.length) geo.cities = a.cities.map((c) => (c.radius ? { key: c.key, radius: c.radius, distance_unit: 'kilometer' } : { key: c.key }));

    const targeting = {
      geo_locations: geo,
      age_min: a.age_min,
      age_max: a.age_max,
      targeting_automation: { advantage_audience: a.advantage_audience ? 1 : 0 }
    };
    if (a.genders?.length) targeting.genders = a.genders;
    if (a.interests?.length) targeting.flexible_spec = [{ interests: a.interests }];
    if (a.custom_audience_ids?.length) targeting.custom_audiences = a.custom_audience_ids.map((id) => ({ id }));
    if (a.excluded_custom_audience_ids?.length) targeting.excluded_custom_audiences = a.excluded_custom_audience_ids.map((id) => ({ id }));
    if (a.publisher_platforms?.length) targeting.publisher_platforms = a.publisher_platforms;
    Object.assign(targeting, a.targeting_override || {});

    const promoted = {};
    if (a.pixel_id) promoted.pixel_id = a.pixel_id;
    if (a.conversion_event) promoted.custom_event_type = a.conversion_event;
    if (a.page_id && !a.pixel_id) promoted.page_id = a.page_id;

    const params = {
      name: a.name,
      campaign_id: a.campaign_id,
      optimization_goal: a.optimization_goal,
      billing_event: a.billing_event,
      destination_type: a.destination_type,
      status: a.status,
      targeting,
      ...budget,
      bid_strategy: a.bid_strategy,
      bid_amount: a.bid_amount,
      bid_constraints: a.min_roas ? { roas_average_floor: Math.round(a.min_roas * 10000) } : undefined,
      promoted_object: Object.keys(promoted).length ? promoted : undefined,
      start_time: a.start_time,
      end_time: a.end_time
    };
    const result = await w.post(`/${acc}/adsets`, params);
    return { adset_id: result.id, result };
  });

  // ── Creative assets ──────────────────────────────────────────────────────

  writeTool(server, ctx, 'upload_ad_image', {
    description: 'Upload an image to the ad account image library. Returns image_hash for create_ad_creative. ' +
      'Give a public https image_url or base64 image_base64.',
    inputSchema: {
      ad_account_id: accountId,
      image_url: z.string().optional(),
      image_base64: z.string().optional(),
      name: z.string().max(200).optional()
    }
  }, async ({ ad_account_id, image_url, image_base64, name }, w) => {
    const acc = await guard.account(ad_account_id);
    if (!!image_url === !!image_base64) throw new UserError('Provide exactly one of image_url or image_base64.');

    let bytes = image_base64?.replace(/^data:[^;]+;base64,/, '');
    if (image_url) {
      const url = await assertPublicHttpsUrl(image_url);
      if (w.dryRun) {
        bytes = '<downloaded at run time>';
      } else {
        const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new UserError(`Downloading image failed: HTTP ${res.status}`);
        const type = res.headers.get('content-type') || '';
        if (!type.startsWith('image/')) throw new UserError(`URL did not return an image (content-type: ${type || 'unknown'}).`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > ctx.maxImageBytes) throw new UserError(`Image is larger than ${ctx.maxImageBytes} bytes.`);
        bytes = buf.toString('base64');
      }
    } else if (Buffer.byteLength(bytes, 'base64') > ctx.maxImageBytes) {
      throw new UserError(`Image is larger than ${ctx.maxImageBytes} bytes.`);
    }

    const result = await w.post(`/${acc}/adimages`, { bytes, name });
    const first = result?.images ? Object.values(result.images)[0] : null;
    return { image_hash: first?.hash ?? null, url: first?.url ?? null, result: w.dryRun ? result : undefined };
  });

  writeTool(server, ctx, 'upload_ad_video', {
    description: 'Upload a video to the ad account from a public URL. Returns video_id for create_ad_creative. ' +
      'Meta processes the video asynchronously; it may take a few minutes before it can be used.',
    inputSchema: {
      ad_account_id: accountId,
      file_url: z.string().url().refine((u) => u.startsWith('https://'), 'must be https'),
      name: z.string().max(200).optional()
    }
  }, async ({ ad_account_id, file_url, name }, w) => {
    const acc = await guard.account(ad_account_id);
    const result = await w.post(`/${acc}/advideos`, { file_url, name });
    return { video_id: result.id, result };
  });

  writeTool(server, ctx, 'create_ad_creative', {
    description: 'Create a single-image or single-video ad creative. Needs page_id (get_pages) and image_hash (upload_ad_image) or video_id (upload_ad_video).',
    inputSchema: {
      ad_account_id: accountId,
      name: z.string().min(1).max(200),
      page_id: objectId('Facebook Page ID'),
      instagram_user_id: objectId('Instagram account ID').optional().describe('Instagram account to run as. Omit to use the Page.'),
      link: z.string().url().describe('Destination URL.'),
      message: z.string().max(5000).describe('Primary text.'),
      headline: z.string().max(255).optional(),
      description: z.string().max(255).optional(),
      call_to_action: z.enum(CTA_TYPES).default('LEARN_MORE'),
      image_hash: z.string().optional(),
      video_id: objectId('Video ID').optional(),
      thumbnail_image_hash: z.string().optional().describe('Video thumbnail (image_hash). Required by Meta for video creatives unless thumbnail_url is given.'),
      thumbnail_url: z.string().url().optional()
    }
  }, async (a, w) => {
    const acc = await guard.account(a.ad_account_id);
    if (!!a.image_hash === !!a.video_id) throw new UserError('Provide exactly one of image_hash or video_id.');
    const cta = a.call_to_action === 'NO_BUTTON' ? undefined : { type: a.call_to_action, value: { link: a.link } };

    const spec = { page_id: a.page_id };
    if (a.instagram_user_id) spec.instagram_user_id = a.instagram_user_id;
    if (a.image_hash) {
      spec.link_data = { link: a.link, message: a.message, name: a.headline, description: a.description, image_hash: a.image_hash, call_to_action: cta };
    } else {
      if (!a.thumbnail_image_hash && !a.thumbnail_url) throw new UserError('Video creatives need thumbnail_image_hash or thumbnail_url.');
      spec.video_data = {
        video_id: a.video_id, message: a.message, title: a.headline, link_description: a.description,
        image_hash: a.thumbnail_image_hash, image_url: a.thumbnail_url,
        call_to_action: cta || { type: 'LEARN_MORE', value: { link: a.link } }
      };
    }
    // Strip undefined keys so they are not serialised as null.
    const clean = JSON.parse(JSON.stringify(spec));
    const result = await w.post(`/${acc}/adcreatives`, { name: a.name, object_story_spec: clean });
    return { creative_id: result.id, result };
  });

  // ── Ads ──────────────────────────────────────────────────────────────────

  writeTool(server, ctx, 'create_ad', {
    description: 'Create an ad in an ad set from an existing creative. Created PAUSED by default.',
    inputSchema: {
      ad_account_id: accountId,
      adset_id: objectId('Ad set ID'),
      creative_id: objectId('Creative ID'),
      name: z.string().min(1).max(400),
      status: statusEnum.default('PAUSED')
    }
  }, async ({ ad_account_id, adset_id, creative_id, name, status }, w) => {
    const acc = await guard.account(ad_account_id);
    await guard.object(adset_id);
    const result = await w.post(`/${acc}/ads`, { name, adset_id, creative: { creative_id }, status });
    return { ad_id: result.id, result };
  });

  writeTool(server, ctx, 'update_ad_status', {
    description: 'Pause or activate an ad.',
    inputSchema: { ad_id: objectId('Ad ID'), status: statusEnum }
  }, async ({ ad_id, status }, w) => {
    await guard.object(ad_id);
    return { ad_id, status, result: await w.post(`/${ad_id}`, { status }) };
  });

  writeTool(server, ctx, 'duplicate_ad', {
    description: 'Copy an existing ad, optionally into a different ad set. The copy is PAUSED by default.',
    inputSchema: {
      ad_id: objectId('Ad ID'),
      adset_id: objectId('Target ad set ID').optional().describe('Omit to keep it in the same ad set.'),
      status_option: z.enum(['ACTIVE', 'PAUSED', 'INHERITED_FROM_SOURCE']).default('PAUSED')
    }
  }, async ({ ad_id, adset_id, status_option }, w) => {
    await guard.object(ad_id);
    if (adset_id) await guard.object(adset_id);
    const result = await w.post(`/${ad_id}/copies`, { adset_id, status_option });
    return { original_ad_id: ad_id, new_ad_id: result.copied_ad_id ?? result.id ?? null, result };
  });
}
