import geoip from 'geoip-lite';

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

export function resolveVisitorLocation(ip: string | null, headers: HeaderMap = {}) {
  const geo = ip ? geoip.lookup(ip) : null;
  return {
    ipAddress: ip,
    countryCode: header(headers, 'cf-ipcountry') || header(headers, 'x-country-code') || header(headers, 'x-vercel-ip-country') || geo?.country || null,
    country: header(headers, 'x-country-name') || geo?.country || null,
    region: header(headers, 'x-region') || header(headers, 'x-vercel-ip-country-region') || geo?.region || null,
    city: header(headers, 'x-city') || header(headers, 'x-vercel-ip-city') || geo?.city || null,
  };
}
