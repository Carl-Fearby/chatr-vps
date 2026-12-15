declare module 'geoip-lite' {
  export interface GeoIpLocation {
    country: string;
    region: string;
    city: string;
    ll: [number, number];
    metro: number;
    area: number;
  }

  export function lookup(ip: string): GeoIpLocation | null;
}
