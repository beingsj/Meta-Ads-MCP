import { z } from 'zod';
import { accountId, objectId, limit, after, page, readTool, UserError } from './common.js';

const DATE_PRESETS = [
  'today', 'yesterday', 'this_week_mon_today', 'last_week_mon_sun', 'last_3d', 'last_7d', 'last_14d',
  'last_28d', 'last_30d', 'last_90d', 'this_month', 'last_month', 'this_quarter', 'last_quarter',
  'this_year', 'last_year', 'maximum'
];

const BREAKDOWNS = [
  'age', 'gender', 'country', 'region', 'dma', 'publisher_platform', 'platform_position',
  'impression_device', 'device_platform', 'hourly_stats_aggregated_by_advertiser_time_zone'
];

const DEFAULT_INSIGHT_FIELDS = [
  'account_id', 'account_name', 'campaign_id', 'campaign_name', 'adset_id', 'adset_name', 'ad_id', 'ad_name',
  'spend', 'impressions', 'reach', 'frequency', 'clicks', 'inline_link_clicks', 'outbound_clicks',
  'ctr', 'inline_link_click_ctr', 'cpc', 'cost_per_inline_link_click', 'cpm',
  'actions', 'action_values', 'cost_per_action_type', 'purchase_roas', 'date_start', 'date_stop'
];

const EFFECTIVE_STATUSES = ['ACTIVE', 'PAUSED', 'DELETED', 'ARCHIVED', 'IN_PROCESS', 'WITH_ISSUES',
  'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'PENDING_REVIEW', 'DISAPPROVED', 'PREAPPROVED', 'PENDING_BILLING_INFO'];

const statusFilter = z.array(z.enum(EFFECTIVE_STATUSES)).optional()
  .describe('Only return objects with these effective statuses, e.g. ["ACTIVE"].');

function statusFiltering(statuses) {
  return statuses?.length ? [{ field: 'effective_status', operator: 'IN', value: statuses }] : undefined;
}

export function registerReadTools(server, { meta, guard }) {
  readTool(server, 'get_ad_accounts', {
    description: 'List Meta ad accounts accessible to the server token (filtered by this API key\'s allowlist).',
    inputSchema: { limit: limit(100, 25), after }
  }, async ({ limit, after }) => {
    const body = await meta.get('/me/adaccounts', {
      fields: 'id,account_id,name,account_status,currency,timezone_name,amount_spent,business{id,name}',
      limit, after
    });
    const result = page(body);
    result.data = result.data.filter((a) => guard.isAllowed(a.id));
    return result;
  });

  readTool(server, 'get_campaigns', {
    description: 'List campaigns in an ad account.',
    inputSchema: { ad_account_id: accountId, effective_status: statusFilter, limit: limit(), after }
  }, async ({ ad_account_id, effective_status, limit, after }) => {
    const acc = await guard.account(ad_account_id);
    return page(await meta.get(`/${acc}/campaigns`, {
      fields: 'id,name,status,effective_status,objective,buying_type,bid_strategy,daily_budget,lifetime_budget,budget_remaining,special_ad_categories,start_time,stop_time,created_time,updated_time',
      filtering: statusFiltering(effective_status), limit, after
    }));
  });

  readTool(server, 'get_adsets', {
    description: 'List ad sets in a campaign or, if no campaign_id is given, in a whole ad account.',
    inputSchema: {
      ad_account_id: accountId.optional(),
      campaign_id: objectId('Campaign ID').optional(),
      effective_status: statusFilter,
      limit: limit(), after
    }
  }, async ({ ad_account_id, campaign_id, effective_status, limit, after }) => {
    let node;
    if (campaign_id) node = await guard.object(campaign_id);
    else if (ad_account_id) node = await guard.account(ad_account_id);
    else throw new UserError('Provide campaign_id or ad_account_id.');
    return page(await meta.get(`/${node}/adsets`, {
      fields: 'id,name,campaign_id,status,effective_status,optimization_goal,billing_event,bid_strategy,bid_amount,daily_budget,lifetime_budget,budget_remaining,destination_type,promoted_object,targeting,start_time,end_time,created_time,updated_time',
      filtering: statusFiltering(effective_status), limit, after
    }));
  });

  readTool(server, 'get_ads', {
    description: 'List ads in an ad set, a campaign, or a whole ad account (most specific ID wins).',
    inputSchema: {
      ad_account_id: accountId.optional(),
      campaign_id: objectId('Campaign ID').optional(),
      adset_id: objectId('Ad set ID').optional(),
      effective_status: statusFilter,
      limit: limit(), after
    }
  }, async ({ ad_account_id, campaign_id, adset_id, effective_status, limit, after }) => {
    let node;
    if (adset_id) node = await guard.object(adset_id);
    else if (campaign_id) node = await guard.object(campaign_id);
    else if (ad_account_id) node = await guard.account(ad_account_id);
    else throw new UserError('Provide adset_id, campaign_id or ad_account_id.');
    return page(await meta.get(`/${node}/ads`, {
      fields: 'id,name,campaign_id,adset_id,status,effective_status,issues_info,created_time,updated_time,creative{id,name,title,body,thumbnail_url,effective_object_story_id,call_to_action_type}',
      filtering: statusFiltering(effective_status), limit, after
    }));
  });

  readTool(server, 'get_insights', {
    description: 'Performance metrics. Query an ad account, or a specific campaign/ad set/ad via object_id. ' +
      '`level` sets the row granularity (e.g. ad_account_id + level=ad gives one row per ad). ' +
      'Use date_preset OR time_range; time_increment=1 gives daily rows.',
    inputSchema: {
      ad_account_id: accountId.optional(),
      object_id: objectId('Campaign, ad set or ad ID').optional(),
      level: z.enum(['account', 'campaign', 'adset', 'ad']).default('campaign'),
      date_preset: z.enum(DATE_PRESETS).optional().describe('Defaults to last_30d when no time_range is given.'),
      time_range: z.object({
        since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
      }).optional().describe('Custom date range, YYYY-MM-DD, in the ad account timezone.'),
      time_increment: z.string().regex(/^(monthly|all_days|[1-9]\d?)$/).optional()
        .describe('"1" = daily rows, "7" = weekly, "monthly", or "all_days" (default).'),
      breakdowns: z.array(z.enum(BREAKDOWNS)).max(3).optional().describe('Split rows by e.g. ["age","gender"] or ["publisher_platform"].'),
      fields: z.array(z.string().regex(/^[a-z_]+$/)).optional().describe('Override the default metric list.'),
      effective_status: statusFilter.describe('Filter rows by the effective status of the object at `level`.'),
      limit: limit(500, 100), after
    }
  }, async (args) => {
    let node;
    if (args.object_id) node = await guard.object(args.object_id);
    else if (args.ad_account_id) node = await guard.account(args.ad_account_id);
    else throw new UserError('Provide ad_account_id or object_id.');
    if (args.date_preset && args.time_range) throw new UserError('Use either date_preset or time_range, not both.');
    if (args.time_range && args.time_range.since > args.time_range.until) throw new UserError('time_range.since must be on or before time_range.until.');

    const filtering = args.effective_status?.length && args.level !== 'account'
      ? [{ field: `${args.level}.effective_status`, operator: 'IN', value: args.effective_status }]
      : undefined;

    return page(await meta.get(`/${node}/insights`, {
      fields: (args.fields?.length ? args.fields : DEFAULT_INSIGHT_FIELDS).join(','),
      level: args.level,
      date_preset: args.time_range ? undefined : (args.date_preset || 'last_30d'),
      time_range: args.time_range,
      time_increment: args.time_increment,
      breakdowns: args.breakdowns?.join(','),
      filtering,
      limit: args.limit,
      after: args.after
    }));
  });

  // ── Lookups needed to build campaigns, ad sets and ads ───────────────────

  readTool(server, 'get_pages', {
    description: 'List Facebook Pages this ad account can advertise for (page_id is needed to create creatives).',
    inputSchema: { ad_account_id: accountId, limit: limit(), after }
  }, async ({ ad_account_id, limit, after }) => {
    const acc = await guard.account(ad_account_id);
    return page(await meta.get(`/${acc}/promote_pages`, { fields: 'id,name,link,instagram_business_account{id,username}', limit, after }));
  });

  readTool(server, 'get_pixels', {
    description: 'List Meta pixels / datasets on an ad account (pixel_id is needed for Sales and website-Leads ad sets).',
    inputSchema: { ad_account_id: accountId, limit: limit(), after }
  }, async ({ ad_account_id, limit, after }) => {
    const acc = await guard.account(ad_account_id);
    return page(await meta.get(`/${acc}/adspixels`, { fields: 'id,name,last_fired_time,is_unavailable', limit, after }));
  });

  readTool(server, 'get_custom_audiences', {
    description: 'List custom and lookalike audiences on an ad account.',
    inputSchema: { ad_account_id: accountId, limit: limit(), after }
  }, async ({ ad_account_id, limit, after }) => {
    const acc = await guard.account(ad_account_id);
    return page(await meta.get(`/${acc}/customaudiences`, {
      fields: 'id,name,subtype,approximate_count_lower_bound,approximate_count_upper_bound,delivery_status,operation_status,time_updated',
      limit, after
    }));
  });

  readTool(server, 'search_targeting', {
    description: 'Search targeting options: interests (type=adinterest) or locations such as cities/regions (type=adgeolocation). ' +
      'Use the returned id/key values in create_adset targeting.',
    inputSchema: {
      type: z.enum(['adinterest', 'adgeolocation']),
      q: z.string().min(1).max(100).describe('Search text, e.g. "yoga" or "Jaipur".'),
      location_types: z.array(z.enum(['country', 'region', 'city', 'zip', 'geo_market'])).optional()
        .describe('Only for adgeolocation.'),
      limit: limit(100, 25)
    }
  }, async ({ type, q, location_types, limit }) => {
    return page(await meta.get('/search', {
      type, q, limit,
      location_types: type === 'adgeolocation' && location_types?.length ? location_types : undefined
    }));
  });

  readTool(server, 'get_ad_creatives', {
    description: 'List ad creatives on an ad account.',
    inputSchema: { ad_account_id: accountId, limit: limit(), after }
  }, async ({ ad_account_id, limit, after }) => {
    const acc = await guard.account(ad_account_id);
    return page(await meta.get(`/${acc}/adcreatives`, {
      fields: 'id,name,status,title,body,call_to_action_type,image_hash,thumbnail_url,object_story_spec,effective_object_story_id',
      limit, after
    }));
  });
}
