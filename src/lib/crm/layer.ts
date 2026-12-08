/* In-memory Hub layer (notes, tags, segments) for mock mode and tests. Mirrors the rules of crm-hub-layer.sql:
 * trimmed notes of 1–4000 characters, normalized tags, segment names unique ignoring case. */
import { DuplicateSegment, NOTE_MAX, normalizeTag, segmentCriteria, type ClientLayer, type ClientNote, type ClientSegment, type SegmentCriteria } from '../../domain/clients.ts';
import type { LayerAuthor } from '../../repositories/types.ts';

export interface LayerStore {
  layer(id: string): ClientLayer;
  addNote(id: string, body: string, author: LayerAuthor, at: Date): ClientNote;
  setTag(id: string, tag: string, on: boolean, author: LayerAuthor, at: Date): void;
  tagged(tag: string): Set<string>;
  tagCounts(): { tag: string; clients: number }[];
  segments(): ClientSegment[];
  saveSegment(name: string, criteria: SegmentCriteria, author: LayerAuthor, at: Date): ClientSegment;
  deleteSegment(id: string): boolean;
  /** Every change, oldest first, like crm.hub_activity. */
  activity: { at: string; author: string; action: string; customerId: string | null }[];
}

export function createLayerStore(): LayerStore {
  const notes = new Map<string, ClientNote[]>();
  const tags = new Map<string, Map<string, { author: string; at: string }>>();
  const segments: ClientSegment[] = [];
  const activity: LayerStore['activity'] = [];
  let seq = 0;
  const log = (author: LayerAuthor, action: string, customerId: string | null, at: Date) =>
    activity.push({ at: at.toISOString(), author: author.name, action, customerId });

  return {
    activity,
    layer: (id) => ({
      notes: [...(notes.get(id) ?? [])].sort((a, b) => b.at.localeCompare(a.at) || Number(b.id) - Number(a.id)),
      tags: [...(tags.get(id) ?? new Map())].map(([tag, t]) => ({ tag, ...t })).sort((a, b) => a.tag.localeCompare(b.tag))
    }),
    addNote(id, body, author, at) {
      const text = body.trim();
      if (!text || text.length > NOTE_MAX) throw new RangeError(`A note is 1 to ${NOTE_MAX} characters.`);
      const note = { id: String(++seq), body: text, author: author.name, at: at.toISOString() };
      notes.set(id, [...(notes.get(id) ?? []), note]);
      log(author, 'note.added', id, at);
      return note;
    },
    setTag(id, raw, on, author, at) {
      const tag = normalizeTag(raw);
      if (!tag) throw new RangeError('A tag is 1 to 32 lower-case letters, digits, spaces or hyphens.');
      const mine = tags.get(id) ?? new Map();
      if (on && !mine.has(tag)) { mine.set(tag, { author: author.name, at: at.toISOString() }); log(author, 'tag.added', id, at); }
      if (!on && mine.delete(tag)) log(author, 'tag.removed', id, at);
      tags.set(id, mine);
    },
    tagged: (tag) => new Set([...tags].filter(([, t]) => t.has(tag)).map(([id]) => id)),
    tagCounts() {
      const counts = new Map<string, number>();
      for (const t of tags.values()) for (const tag of t.keys()) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      return [...counts].map(([tag, clients]) => ({ tag, clients })).sort((a, b) => b.clients - a.clients || a.tag.localeCompare(b.tag));
    },
    segments: () => [...segments].sort((a, b) => a.name.localeCompare(b.name)),
    saveSegment(name, criteria, author, at) {
      const n = name.trim();
      if (!n || n.length > 80) throw new RangeError('A segment name is 1 to 80 characters.');
      if (segments.some((s) => s.name.toLowerCase() === n.toLowerCase())) throw new DuplicateSegment(n);
      const seg = { id: crypto.randomUUID(), name: n, criteria: segmentCriteria(criteria), author: author.name, createdAt: at.toISOString() };
      segments.push(seg);
      log(author, 'segment.saved', null, at);
      return seg;
    },
    deleteSegment(id) {
      const i = segments.findIndex((s) => s.id === id);
      if (i < 0) return false;
      segments.splice(i, 1);
      return true;
    }
  };
}
