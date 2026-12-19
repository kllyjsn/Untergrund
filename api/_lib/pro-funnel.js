export const PRO_CLIENT_EVENTS = ['pro_upsell_click', 'pro_compare_click', 'pro_pricing_view', 'pro_account_complete', 'pro_checkout_start'];
export const GUIDE_EVENTS = ['guide_shown', 'guide_prompt', 'guide_arrangements', 'guide_preview', 'guide_compared',
  'guide_pick', 'guide_saved', 'guide_pro_offer', 'guide_pro_click', 'guide_skip', 'guide_done'];
export const PRO_ACTIVATION = 'pro_activation';
export const DAILY_STATS_TTL = 400 * 86400;
export const dailyStatsKey = (day) => `untergrund:ev:d:${day}`;

const syncBadge = `
local previous = redis.call('ZREVRANGEBYSCORE', KEYS[1], '+inf', '-inf', 'LIMIT', 0, 1)[1]
local version = tonumber(ARGV[1])
if previous and tonumber(previous:match('^(%d+):')) >= version then return 0 end
if ARGV[2] == '1' and (not previous or previous:sub(-2) ~= ':1') then
  redis.call('HINCRBY', KEYS[2], ARGV[3], 1)
  redis.call('EXPIRE', KEYS[2], ARGV[4])
end
redis.call('ZADD', KEYS[1], version, ARGV[1] .. ':' .. ARGV[2])
redis.call('ZREMRANGEBYRANK', KEYS[1], 0, -2)
return 1
`;

export const proFunnelScripts = {
  [syncBadge]: (call, [badge, daily], [version, active, event, ttl]) => {
    const [previous] = call('ZREVRANGEBYSCORE', badge, '+inf', '-inf', 'LIMIT', 0, 1);
    if (previous && +previous.split(':')[0] >= +version) return 0;
    if (active === '1' && !previous?.endsWith(':1')) {
      call('HINCRBY', daily, event, 1);
      call('EXPIRE', daily, ttl);
    }
    call('ZADD', badge, version, `${version}:${active}`);
    call('ZREMRANGEBYRANK', badge, 0, -2);
    return 1;
  },
};

export const syncLiveProBadge = (kv, badge, version, active, day) =>
  kv.cmd(['EVAL', syncBadge, 2, badge, dailyStatsKey(day), version, active ? '1' : '0', PRO_ACTIVATION, DAILY_STATS_TTL]);
