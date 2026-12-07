import { cleanPath } from './access.ts';

const MAPS_API = 'https://maps.googleapis.com';
const MAPS_ASSETS = 'https://maps.gstatic.com';
const MAPS_RESOURCES = 'https://mapsresources-pa.googleapis.com';
const AERIAL_HOSTS = ['khmdb0', 'khmdb1', 'khm', 'khm0', 'khm1', 'khms0', 'khms1', 'khms2', 'khms3']
  .flatMap((host) => [`https://${host}.google.com`, `https://${host}.googleapis.com`]);

export function isGoogleMapsPage(url: URL): boolean {
  const path = cleanPath(url.pathname);
  return path === '/' || path === '/coverage' || path === '/markets' ||
    ((path === '/properties' || path === '/properties/cook-county') && url.searchParams.get('view') !== 'list');
}

// Google publishes the hosts used by its raster map and satellite imagery.
// https://developers.google.com/maps/domains#maps-javascript-api
export function googleMapsContentSecurityPolicy(policy: string): string {
  return policy
    .replace("script-src 'self'", `script-src 'self' ${MAPS_API} ${MAPS_ASSETS}`)
    .replace("img-src 'self'", `img-src 'self' ${MAPS_API} ${MAPS_ASSETS} ${MAPS_RESOURCES} ${AERIAL_HOSTS.join(' ')}`)
    .replace("connect-src 'self'", `connect-src 'self' ${MAPS_API} ${MAPS_ASSETS} ${MAPS_RESOURCES} ${AERIAL_HOSTS.join(' ')} https://csi.gstatic.com`);
}
