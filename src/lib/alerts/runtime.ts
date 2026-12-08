/* Wires the internal alert sender to AWS: SES v2 for sending, a DynamoDB table for the log. Locally (no
 * ALERT_LOG_TABLE) the log is in memory and nothing is sent unless SES settings are present. */
import { DynamoDBClient, PutItemCommand, QueryCommand, type AttributeValue } from '@aws-sdk/client-dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { memoryAlertLog, sendInternalAlert, type AlertConfig, type AlertLog, type AlertLogEntry, type AlertOutcome, type AlertTransport, type SendInput } from './email.ts';

const SCOPE = 'alert';
const OUTCOMES: AlertOutcome[] = ['sent', 'quiet', 'refused', 'unconfigured', 'failed'];
const s = (v: string): AttributeValue => ({ S: v });

export function dynamoAlertLog(db: DynamoDBClient, table: string): AlertLog {
  return {
    async write(e) {
      await db.send(new PutItemCommand({
        TableName: table,
        Item: { scope: s(SCOPE), id: s(e.id), at: s(e.at), source: s(e.source), subject: s(e.subject), to: s(e.to.join(',')), outcome: s(e.outcome),
          ...(e.detail && { detail: s(e.detail) }), ...(e.messageId && { messageId: s(e.messageId) }) },
        ConditionExpression: 'attribute_not_exists(id)'
      }));
    },
    async recent(limit) {
      const out = await db.send(new QueryCommand({
        TableName: table, KeyConditionExpression: '#scope = :scope', ExpressionAttributeNames: { '#scope': 'scope' },
        ExpressionAttributeValues: { ':scope': s(SCOPE) }, ScanIndexForward: false, Limit: limit
      }));
      return (out.Items ?? []).flatMap((i): AlertLogEntry[] => {
        const outcome = i.outcome?.S as AlertOutcome | undefined;
        if (!i.id?.S || !i.at?.S || !outcome || !OUTCOMES.includes(outcome)) return [];
        return [{ id: i.id.S, at: i.at.S, source: i.source?.S ?? '', subject: i.subject?.S ?? '', to: (i.to?.S ?? '').split(',').filter(Boolean),
          outcome, detail: i.detail?.S ?? null, messageId: i.messageId?.S ?? null }];
      });
    }
  };
}

export function sesTransport(ses: SESv2Client): AlertTransport {
  return {
    async send({ from, to, subject, body }) {
      const out = await ses.send(new SendEmailCommand({
        FromEmailAddress: from, Destination: { ToAddresses: to },
        Content: { Simple: { Subject: { Data: subject, Charset: 'UTF-8' }, Body: { Text: { Data: body, Charset: 'UTF-8' } } } }
      }));
      return { messageId: out.MessageId ?? '' };
    }
  };
}

let memory: AlertLog | undefined;
let db: DynamoDBClient | undefined;
let ses: SESv2Client | undefined;

export function alertConfig(env: NodeJS.ProcessEnv): AlertConfig {
  return { from: env.ALERT_FROM?.trim() || null, recipients: env.ALERT_RECIPIENTS?.trim() || null };
}

export function alertLog(env: NodeJS.ProcessEnv): { log: AlertLog; kind: 'dynamodb' | 'memory' } {
  const table = env.ALERT_LOG_TABLE?.trim();
  if (!table) return { log: (memory ??= memoryAlertLog()), kind: 'memory' };
  db ??= new DynamoDBClient({ region: env.AWS_REGION || 'us-east-1', maxAttempts: 2 });
  return { log: dynamoAlertLog(db, table), kind: 'dynamodb' };
}

/** SES only when a sender is configured; otherwise sends are logged as unconfigured. */
function transport(env: NodeJS.ProcessEnv): AlertTransport | null {
  if (!env.ALERT_FROM?.trim()) return null;
  ses ??= new SESv2Client({ region: env.ALERT_SES_REGION || env.AWS_REGION || 'us-east-1', maxAttempts: 2 });
  return sesTransport(ses);
}

/** Send an internal alert with this process's configuration. See email.ts for the rules. */
export function sendAlert(input: SendInput, env: NodeJS.ProcessEnv = process.env, now = new Date()) {
  return sendInternalAlert(input, { now, config: alertConfig(env), transport: transport(env), log: alertLog(env).log });
}
