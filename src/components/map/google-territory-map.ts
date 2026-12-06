import census from '../../data/geography/chicago-zctas-2020.json';

type LatLng = { lat(): number; lng(): number };
type LatLngBounds = { extend(point: LatLng): void; getCenter(): LatLng; isEmpty(): boolean };
type Feature = {
  getId(): string;
  getGeometry(): { forEachLatLng(callback: (point: LatLng) => void): void };
};
type PolygonStyle = {
  fillColor: string;
  fillOpacity: number;
  strokeColor: string;
  strokeOpacity: number;
  strokeWeight: number;
  clickable: boolean;
  zIndex: number;
};
type CensusFeature = (typeof census.features)[number];
type GoogleMap = {
  fitBounds(bounds: LatLngBounds, padding: number): void;
  addListener(event: 'tilesloaded', callback: () => void): { remove(): void };
  data: {
    addGeoJson(data: { type: 'FeatureCollection'; features: CensusFeature[] }, options: { idPropertyName: 'zip' }): Feature[];
    setStyle(style: (feature: Feature) => PolygonStyle): void;
    overrideStyle(feature: Feature, style: Partial<PolygonStyle>): void;
    revertStyle(feature: Feature): void;
    addListener(event: 'click' | 'mouseover' | 'mouseout', callback: (event: { feature: Feature }) => void): void;
  };
};
type Overlay = {
  getPanes(): { floatPane: HTMLElement };
  getProjection(): { fromLatLngToDivPixel(point: LatLng): { x: number; y: number } | null };
  onAdd(): void;
  draw(): void;
  onRemove(): void;
  setMap(map: GoogleMap): void;
};
type Maps = {
  Map: new (host: HTMLElement, options: Record<string, unknown>) => GoogleMap;
  LatLngBounds: new () => LatLngBounds;
  OverlayView: new () => Overlay;
};
const googleWindow = window as Window & {
  google?: { maps: Maps };
  arrGoogleMapsReady?: () => void;
  gm_authFailure?: () => void;
};

const AUTH_FAILURE = 'arr-google-maps-auth-failure';
let mapsPromise: Promise<Maps> | undefined;

function loadGoogleMaps(key: string): Promise<Maps> {
  return mapsPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const url = new URL('https://maps.googleapis.com/maps/api/js');
    url.search = new URLSearchParams({ key, loading: 'async', v: 'quarterly', callback: 'arrGoogleMapsReady' }).toString();
    googleWindow.arrGoogleMapsReady = () => {
      delete googleWindow.arrGoogleMapsReady;
      const maps = googleWindow.google?.maps;
      if (maps) resolve(maps);
      else reject(new Error('Google Maps is unavailable.'));
    };
    googleWindow.gm_authFailure = () => {
      reject(new Error('Google Maps authentication failed.'));
      window.dispatchEvent(new Event(AUTH_FAILURE));
    };
    script.onerror = () => reject(new Error('Google Maps failed to load.'));
    script.src = url.href;
    script.async = true;
    document.head.append(script);
  });
}

type ZipLabel = { zip: string; center: LatLng; selected: boolean };

function addLabels(maps: Maps, map: GoogleMap, labels: ZipLabel[]) {
  const overlay = new maps.OverlayView();
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  const markers = labels.map(({ zip, center, selected }) => {
    const node = document.createElement('span');
    node.className = selected ? 'map-zip-label is-selected' : 'map-zip-label';
    node.textContent = zip;
    layer.append(node);
    return { node, center };
  });
  overlay.onAdd = () => { overlay.getPanes().floatPane.append(layer); };
  overlay.onRemove = () => layer.remove();
  overlay.draw = () => {
    const projection = overlay.getProjection();
    const shown: { x: number; y: number }[] = [];
    for (const { node, center } of markers) {
      const point = projection.fromLatLngToDivPixel(center);
      node.hidden = !point || shown.some(({ x, y }) => Math.abs(x - point.x) < 44 && Math.abs(y - point.y) < 20);
      if (point && !node.hidden) {
        node.style.left = `${point.x}px`;
        node.style.top = `${point.y}px`;
        shown.push(point);
      }
    }
  };
  overlay.setMap(map);
}

export async function mountGoogleTerritoryMap(
  host: HTMLElement,
  svg: SVGSVGElement,
  setZoom: (fitBounds?: (focused: boolean) => void) => void,
) {
  const key = host.dataset.googleMap;
  const stage = host.parentElement;
  if (!key || !stage) return;

  const abort = new AbortController();
  let tilesListener: ReturnType<GoogleMap['addListener']> | undefined;
  const fallback = () => {
    clearTimeout(timer);
    abort.abort();
    tilesListener?.remove();
    stage.removeAttribute('data-google-active');
    host.hidden = true;
    host.inert = true;
    setZoom();
  };
  const timer = window.setTimeout(fallback, 10_000);
  window.addEventListener(AUTH_FAILURE, fallback, { signal: abort.signal });

  try {
    const maps = await loadGoogleMaps(key);
    if (abort.signal.aborted) return;
    const links = new Map([...svg.querySelectorAll<SVGAElement>('a[data-zip]')].map((link) => [link.dataset.zip, link]));
    const scope = new Set([...svg.querySelectorAll<SVGElement>('[data-zip]')].map((shape) => shape.dataset.zip));
    const map = new maps.Map(host, {
      backgroundColor: '#1c2835',
      mapTypeControl: true,
      mapTypeControlOptions: { mapTypeIds: ['roadmap', 'satellite'] },
      cameraControl: false,
      fullscreenControl: false,
      streetViewControl: false,
      zoomControl: true,
      gestureHandling: 'cooperative',
      tilt: 0,
      maxZoom: 19,
      styles: [
        { elementType: 'geometry', stylers: [{ color: '#283443' }] },
        { elementType: 'labels.text.fill', stylers: [{ color: '#d5deec' }] },
        { elementType: 'labels.text.stroke', stylers: [{ color: '#202b38' }] },
        { featureType: 'poi', stylers: [{ visibility: 'off' }] },
        { featureType: 'transit', stylers: [{ visibility: 'off' }] },
        { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#485669' }] },
        { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#17293b' }] },
      ],
    });

    const fullBounds = new maps.LatLngBounds();
    const zipBounds = new maps.LatLngBounds();
    const labels: ZipLabel[] = [];
    const features = map.data.addGeoJson({
      type: 'FeatureCollection',
      features: census.features.filter(({ properties }) => scope.has(properties.zip)),
    }, { idPropertyName: 'zip' });
    for (const feature of features) {
      const zip = feature.getId();
      const link = links.get(zip);
      if (!link) continue;
      const bounds = new maps.LatLngBounds();
      const selected = link.getAttribute('aria-current') === 'true';
      feature.getGeometry().forEachLatLng((point) => {
        bounds.extend(point);
        fullBounds.extend(point);
        if (selected) zipBounds.extend(point);
      });
      const label = { zip, center: bounds.getCenter(), selected };
      if (selected) labels.unshift(label);
      else labels.push(label);
    }
    if (fullBounds.isEmpty()) return fallback();

    const swatches = new Map<string, { fillColor: string; strokeColor: string }>();
    for (const link of links.values()) {
      const band = link.dataset.band!;
      if (swatches.has(band)) continue;
      const style = getComputedStyle(link);
      swatches.set(band, {
        fillColor: style.getPropertyValue('--zip-fill').trim(),
        strokeColor: style.getPropertyValue('--zip-stroke').trim(),
      });
    }
    const context = { fillColor: '#2d3544', strokeColor: '#69778c' };
    map.data.setStyle((feature) => {
      const link = links.get(feature.getId());
      const { fillColor, strokeColor } = swatches.get(link?.dataset.band ?? '') ?? context;
      const selected = link?.getAttribute('aria-current') === 'true';
      const stale = link?.classList.contains('stale');
      return {
        fillColor, fillOpacity: selected ? 0.66 : link ? 0.46 : 0.08,
        strokeColor: selected ? '#d3bdff' : stale ? '#f99c00' : strokeColor,
        strokeOpacity: link ? 1 : 0.5, strokeWeight: selected ? 3 : stale ? 2 : 1,
        clickable: !!link, zIndex: selected ? 2 : link ? 1 : 0,
      };
    });
    map.data.addListener('mouseover', ({ feature }) => map.data.overrideStyle(feature, { fillOpacity: 0.75 }));
    map.data.addListener('mouseout', ({ feature }) => map.data.revertStyle(feature));
    map.data.addListener('click', ({ feature }) => {
      const href = links.get(feature.getId())?.getAttribute('href');
      if (href) window.location.assign(href);
    });
    addLabels(maps, map, labels);

    const fitBounds = (focused: boolean) => map.fitBounds(focused && !zipBounds.isEmpty() ? zipBounds : fullBounds, 32);
    tilesListener = map.addListener('tilesloaded', () => {
      clearTimeout(timer);
      tilesListener?.remove();
      if (abort.signal.aborted) return;
      // Leave keyboard focus on the original ZIP controls if someone began using them while the map loaded.
      if (svg.contains(document.activeElement)) return fallback();
      host.inert = false;
      stage.setAttribute('data-google-active', '');
      setZoom(fitBounds);
    });
    fitBounds(false);
  } catch {
    fallback();
  }
}
