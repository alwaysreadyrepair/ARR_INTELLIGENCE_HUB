import type { Property } from '../domain/types.ts';
import { date, HEATING_LABEL, num } from './format.ts';

type Fact = [label: string, value: string];

export interface PropertyPreview {
  address: string;
  location: string;
  facts: Fact[];
  source: string;
  recordHref?: string;
}

interface Parcel {
  address: string;
  city: string;
  zip: string;
  pin: string;
  year_built: number | null;
  sqft: number | null;
}

export function catalogPropertyPreview(parcel: Parcel, source: string): PropertyPreview {
  const facts: Fact[] = [['PIN', parcel.pin]];
  if (parcel.year_built != null) facts.push(['Year built', String(parcel.year_built)]);
  if (parcel.sqft != null) facts.push(['Building area', `${num(parcel.sqft)} sq ft`]);
  return { address: parcel.address, location: [parcel.city, `IL ${parcel.zip}`].filter(Boolean).join(', '), facts, source };
}

export function servicePropertyPreview(property: Property, recordHref: string): PropertyPreview {
  const preview = catalogPropertyPreview({ ...property, year_built: property.yearBuilt }, property.primarySource.label);
  const { facts } = preview;
  if (property.stories) facts.push(['Stories', property.stories]);
  if (property.heatingType !== 'unknown') facts.push(['Heating', HEATING_LABEL[property.heatingType] ?? property.heatingType]);
  if (property.centralAir !== 'unknown') facts.push(['Central air', property.centralAir === 'yes' ? 'Yes' : 'No']);
  if (property.basement !== 'unknown') facts.push(['Basement', property.basement[0]!.toUpperCase() + property.basement.slice(1)]);
  if (property.lastHvacPermitOn) facts.push(['Last HVAC permit', date(property.lastHvacPermitOn)]);
  return { ...preview, recordHref };
}

export function propertyResultsLink(url: URL, options: { path?: string; parcel?: string } = {}): string {
  const params = new URLSearchParams(url.search);
  params.delete('parcel');
  if (options.parcel) params.set('parcel', options.parcel);
  return `${options.path ?? url.pathname}${params.size ? `?${params}` : ''}`;
}

export function propertyIdFromRoute(segment = ''): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
