/// <reference path="./.sst/platform/config.d.ts" />
/* AWS infrastructure, one copy per stage (staging, production): `npm run deploy -- <stage>` (scripts/deploy.ts).
 * Per-stage settings are in deploy.json. The Hub runs as a container on ECS Fargate behind a load balancer; snapshots
 * live in a private S3 bucket. DNS stays with whoever hosts the domain: point it at the `url` output. */
const REGION = 'us-east-2';

export default $config({
  app(input) {
    const production = input?.stage === 'production';
    return { name: 'arr-intelligence-hub', home: 'aws', providers: { aws: { region: REGION } }, removal: production ? 'retain' : 'remove', protect: production };
  },
  async run() {
    const { readFileSync } = await import('node:fs');
    const { deployProblems } = await import('./src/lib/deploy.ts');
    const config = JSON.parse(readFileSync('deploy.json', 'utf8'));
    const problems = deployProblems(config, $app.stage);
    if (problems.length) throw new Error(`Not deploying ${$app.stage}:\n  ${problems.join('\n  ')}`);
    const stage = config[$app.stage];

    // Push copies live to <kind>:backup:<date> first; those expire here.
    const snapshots = new sst.aws.Bucket('Snapshots', {
      lifecycle: ['seo', 'traffic'].map((kind) => ({ id: `${kind}-backups`, prefix: `${kind}:backup:`, expiresIn: '90 days' as const }))
    });
    // No NAT gateway: tasks sit in public subnets with a public IP (SST's default), reachable only through the load balancer.
    const cluster = new sst.aws.Cluster('Cluster', { vpc: new sst.aws.Vpc('Vpc') });
    const hub = new sst.aws.Service('Hub', {
      cluster,
      image: { args: { HUB_HOSTNAME: stage.domain } },
      link: [snapshots],
      environment: { ...stage.vars, SNAPSHOT_BUCKET: snapshots.name, AWS_REGION: REGION },
      loadBalancer: {
        domain: { name: stage.domain, dns: false, cert: stage.cert },
        rules: [{ listen: '80/http', redirect: '443/https' }, { listen: '443/https', forward: '4322/http' }],
        health: { '4322/http': { path: '/api/health' } }
      }
    });
    return { url: hub.url, snapshotBucket: snapshots.name };
  }
});
