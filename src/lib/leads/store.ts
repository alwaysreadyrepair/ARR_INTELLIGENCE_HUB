import {
  ConditionalCheckFailedException, DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand,
  TransactionCanceledException, UpdateItemCommand, type AttributeValue, type TransactWriteItem
} from '@aws-sdk/client-dynamodb';
import { isLeadId, LEADS_PER_PAGE, websiteContactKeys, type Lead, type LeadStore } from './create.ts';

const s = (value: string): AttributeValue => ({ S: value });
const n = (value: number): AttributeValue => ({ N: String(value) });
const scope = s('lead');
const key = (id: string) => ({ scope, id: s(id) });
const deliveryIndex = 'LeadDeliveryIndex';
const recoveryLimit = 20;

function readLead(item: Record<string, AttributeValue> | undefined): Lead {
  const id = item?.id?.S;
  const name = item?.name?.S;
  const source = item?.source?.S;
  const createdAt = item?.createdAt?.S;
  const createdBy = item?.createdBy?.S;
  const analytics = item?.analytics?.S;
  if (!id || !isLeadId(id) || !name || !createdAt || !createdBy || (source !== 'hub' && source !== 'website_form') ||
    (analytics !== 'pending' && analytics !== 'reserved' && analytics !== 'attempting' && analytics !== 'accepted' && analytics !== 'uncertain' && analytics !== 'skipped')) {
    throw new Error('Lead storage returned an invalid record.');
  }
  const websiteSubmissionId = item?.websiteSubmissionId?.S;
  return { id, name, email: item?.email?.S ?? '', phone: item?.phone?.S ?? '', source, createdAt, createdBy, analytics,
    ...(websiteSubmissionId && { websiteSubmissionId }) };
}

let client: DynamoDBClient | undefined;

export function getLeadStore(env: NodeJS.ProcessEnv): LeadStore | undefined {
  const table = env.LEADS_TABLE?.trim();
  if (!table) return undefined;
  client ??= new DynamoDBClient({ region: env.AWS_REGION || 'us-east-1', maxAttempts: 2 });
  return dynamoLeadStore(client, table);
}

export function dynamoLeadStore(db: DynamoDBClient, table: string): LeadStore {
  const notExists = { ConditionExpression: 'attribute_not_exists(#id)', ExpressionAttributeNames: { '#id': 'id' } };
  const get = async (key: Record<string, AttributeValue>) =>
    (await db.send(new GetItemCommand({ TableName: table, Key: key, ConsistentRead: true }))).Item;

  async function update(id: string, condition: string, expression: string, names: Record<string, string>, values: Record<string, AttributeValue>) {
    await db.send(new UpdateItemCommand({
      TableName: table, Key: key(id), ConditionExpression: condition, UpdateExpression: expression,
      ExpressionAttributeNames: names, ExpressionAttributeValues: values
    }));
  }

  async function whenAvailable(action: () => Promise<void>) {
    try { await action(); return true; }
    catch (error) { if (error instanceof ConditionalCheckFailedException) return false; throw error; }
  }

  async function due(state: 'pending' | 'reserved', now: number) {
    const ids: string[] = [];
    let start: Record<string, AttributeValue> | undefined;
    do {
      const result = await db.send(new QueryCommand({
        TableName: table, IndexName: deliveryIndex, KeyConditionExpression: '#status = :status',
        ProjectionExpression: '#id', Limit: recoveryLimit,
        ExpressionAttributeNames: { '#status': 'analytics', '#id': 'id' },
        ExpressionAttributeValues: { ':status': s(state), ...(state === 'reserved' && { ':now': n(now) }) },
        ...(state === 'reserved' && { FilterExpression: 'leaseUntil <= :now' }),
        ...(start && { ExclusiveStartKey: start })
      }));
      ids.push(...(result.Items ?? []).flatMap(item => item.id?.S ? [item.id.S] : []));
      start = result.LastEvaluatedKey;
    } while (start && ids.length < recoveryLimit);
    return ids.slice(0, recoveryLimit);
  }

  return {
    async createOrRead(lead) {
      const item = Object.fromEntries(Object.entries(lead).map(([name, value]) => [name, s(value)]));
      const contacts = websiteContactKeys(lead).map(id => ({ scope: s('website_contact'), id: s(id) }));
      const ref = lead.websiteSubmissionId && { scope: s('website_reference'), id: s(lead.websiteSubmissionId) };
      const writes: TransactWriteItem[] = [{ Put: { TableName: table, Item: { ...item, scope }, ...notExists } }];
      if (lead.source === 'website_form') {
        for (const contact of contacts) writes.push({ Put: { TableName: table, Item: { ...contact, leadId: s(lead.id) } } });
        if (ref) writes.push({ Put: { TableName: table, Item: { ...ref, leadId: s(lead.id) }, ...notExists } });
      } else {
        for (const contact of contacts) writes.push({ ConditionCheck: { TableName: table, Key: contact, ...notExists } });
      }
      try {
        await db.send(new TransactWriteItemsCommand({ TransactItems: writes }));
        return lead;
      } catch (error) {
        if (!(error instanceof TransactionCanceledException)) throw error;
        const retry = await get(key(lead.id));
        if (retry) return readLead(retry);
        const markers = lead.source === 'hub' ? contacts : ref ? [ref] : [];
        for (const marker of markers) {
          const leadId = (await get(marker))?.leadId?.S;
          if (leadId) {
            const existing = await get(key(leadId));
            if (existing) return readLead(existing);
          }
        }
        throw error;
      }
    },
    claim(id, token, now, until) {
      return whenAvailable(() => update(id, '#source = :hub AND (#status = :pending OR (#status = :reserved AND leaseUntil <= :now))',
        'SET #status = :reserved, leaseToken = :token, leaseUntil = :until',
        { '#source': 'source', '#status': 'analytics' },
        { ':hub': s('hub'), ':pending': s('pending'), ':reserved': s('reserved'), ':token': s(token), ':now': n(now), ':until': n(until) }));
    },
    begin(id, token, now) {
      return whenAvailable(() => update(id, '#status = :reserved AND leaseToken = :token AND leaseUntil > :now',
        'SET #status = :attempting REMOVE leaseToken, leaseUntil',
        { '#status': 'analytics' },
        { ':reserved': s('reserved'), ':attempting': s('attempting'), ':token': s(token), ':now': n(now) }));
    },
    async finish(id, status) {
      await update(id, '#status = :attempting', 'SET #status = :result', { '#status': 'analytics' },
        { ':attempting': s('attempting'), ':result': s(status) });
    },
    async recoverable(now) {
      const [pending, reserved] = await Promise.all([due('pending', now), due('reserved', now)]);
      return [...reserved, ...pending];
    },
    async recent(before) {
      const { Items } = await db.send(new QueryCommand({
        TableName: table, KeyConditionExpression: '#scope = :scope',
        ExpressionAttributeNames: { '#scope': 'scope' }, ExpressionAttributeValues: { ':scope': scope },
        ScanIndexForward: false, ConsistentRead: true, Limit: LEADS_PER_PAGE + 1,
        ...(before && { ExclusiveStartKey: key(before) })
      }));
      return (Items ?? []).map(readLead);
    }
  };
}
