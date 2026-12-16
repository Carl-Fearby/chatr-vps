import geoip from 'geoip-lite';
import { isIP, SocketAddress } from 'node:net';
import { redis } from './redis';

type HeaderMap = Record<string, string | string[] | undefined>;

function header(headers: HeaderMap, name: string): string | null {
  const value = headers[name];
  if (Array.isArray(value)) return value[0]?.slice(0, 120) || null;
  return typeof value === 'string' ? value.slice(0, 120) : null;
}

export function getVisitorIp(headers: HeaderMap, fallbackIp?: string | null): string | null {
  const forwarded = header(headers, 'x-forwarded-for');
  return (forwarded ? forwarded.split(',')[0].trim() : fallbackIp) || null;
}

// Compare on one address family so IPv4 and its IPv6-mapped form match.
export function canonicalIp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const address = value.trim();
  const family = isIP(address);
  if (!family) return null;
  return new SocketAddress({ family: 'ipv6', address: family === 4 ? `::ffff:${address}` : address }).address;
}

export function resolveVisitorLocation(ip: string | null, headers: HeaderMap = {}) {
  const geo = ip ? geoip.lookup(ip) : null;
  return {
    ipAddress: ip,
    countryCode: header(headers, 'cf-ipcountry') || header(headers, 'x-country-code') || header(headers, 'x-vercel-ip-country') || geo?.country || null,
    country: header(headers, 'x-country-name') || geo?.country || null,
    region: header(headers, 'x-region') || header(headers, 'x-vercel-ip-country-region') || geo?.region || null,
    city: header(headers, 'x-city') || header(headers, 'x-vercel-ip-city') || geo?.city || null,
    postalCode: null,
    latitude: null,
    longitude: null,
    timezone: null,
    isp: null,
    organization: null,
    asn: null,
  };
}

function isPublicIp(ip: string | null): boolean {
  if (!ip || !isIP(ip)) return false;
  if (ip === '::1' || ip === '127.0.0.1') return false;
  if (ip.includes(':')) {
    return !(/^(fc|fd|fe[89ab])/.test(ip.toLowerCase()) || ip.toLowerCase().startsWith('::ffff:127.'));
  }
  const octets = ip.split('.').map(Number);
  const [a, b] = octets;
  return a !== 10 && a !== 127 && !(a === 192 && b === 168) && !(a === 172 && b >= 16 && b <= 31) && !(a === 169 && b === 254);
}

const GEO_CACHE_TTL = 7 * 24 * 60 * 60;

/** Resolve public IPs with a cached server-side provider result, falling back locally. */
export async function resolveVisitorLocationAsync(ip: string | null, headers: HeaderMap = {}, { cacheOnly = false } = {}) {
  const local = resolveVisitorLocation(ip, headers);
  if (!isPublicIp(ip)) return local;

  const cacheKey = `chatr:visitor:geoip:v2:${ip}`;
  try {
    const cached = await redis.get(cacheKey);
    if (cached) return { ...local, ...JSON.parse(cached), ipAddress: ip };

    if (cacheOnly) return local;

    const response = await fetch(`https://ipwho.is/${encodeURIComponent(ip || '')}`, {
      signal: AbortSignal.timeout(2500),
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return local;
    const data = await response.json() as Record<string, any>;
    if (data.success === false) return local;

    const external = {
      countryCode: typeof data.country_code === 'string' ? data.country_code : local.countryCode,
      country: typeof data.country === 'string' ? data.country : local.country,
      region: typeof data.region === 'string' ? data.region : local.region,
      city: typeof data.city === 'string' ? data.city : local.city,
      postalCode: typeof data.postal === 'string' ? data.postal : null,
      latitude: typeof data.latitude === 'number' ? data.latitude : null,
      longitude: typeof data.longitude === 'number' ? data.longitude : null,
      timezone: typeof data.timezone?.id === 'string' ? data.timezone.id : null,
      isp: typeof data.connection?.isp === 'string' ? data.connection.isp : null,
      organization: typeof data.connection?.org === 'string' ? data.connection.org : null,
      asn: typeof data.connection?.asn === 'number' ? String(data.connection.asn) : null,
    };
    await redis.set(cacheKey, JSON.stringify(external), 'EX', GEO_CACHE_TTL);
    return { ...local, ...external, ipAddress: ip };
  } catch {
    return local;
  }
}
