import { performance } from 'node:perf_hooks';
import pg from 'pg';

const [checkIn, checkOut, guests = '2', rooms] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(databaseUrl).hostname)) {
    throw new Error('Set DATABASE_URL to a local PostgreSQL instance.');
}
process.env.NODE_ENV = 'test';
process.env.STAFF_JWT_SECRET ||= 'availability-profiler-fixture-only-'.repeat(3);

const { availabilityQuerySchema } =
    await import('../src/modules/availability/availability.schemas.ts');
const query = availabilityQuerySchema.parse({
    checkIn,
    checkOut,
    guests,
    ...(rooms ? { rooms } : {}),
});
const { searchAvailability } = await import('../src/modules/availability/availability.service.ts');
const { prisma } = await import('../src/config/database.ts');

const statements = [];
const originalQuery = pg.Client.prototype.query;
pg.Client.prototype.query = function (config, ...args) {
    if (typeof config?.text === 'string' && /^\s*(SELECT|WITH)\b/i.test(config.text)) {
        statements.push({ text: config.text, values: config.values ?? [] });
    }
    return originalQuery.call(this, config, ...args);
};
const explain = new pg.Client({ connectionString: databaseUrl });
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
try {
    let result;
    try {
        result = await searchAvailability(query);
    } finally {
        pg.Client.prototype.query = originalQuery;
    }
    console.log('Room result:', JSON.stringify(result));
    console.log('Captured SELECT statements:', statements.length);
    if (!statements.length) throw new Error('No availability SQL was captured.');
    for (let warmup = 0; warmup < 5; warmup++) await searchAvailability(query);
    const elapsed = [];
    for (let iteration = 0; iteration < 31; iteration++) {
        const start = performance.now();
        await searchAvailability(query);
        elapsed.push(performance.now() - start);
    }
    console.log('Direct availability median (ms):', median(elapsed).toFixed(3));
    await explain.connect();
    for (const [index, statement] of statements.entries()) {
        let plan;
        const times = [];
        for (let iteration = 0; iteration < 12; iteration++) {
            const result = await explain.query(
                'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + statement.text,
                statement.values,
            );
            [plan] = result.rows[0]['QUERY PLAN'];
            if (iteration) times.push(plan['Execution Time']);
        }
        console.log('\nQuery', index + 1, 'median execution (ms):', median(times));
        console.log(statement.text, JSON.stringify(statement.values));
        console.log(JSON.stringify(plan.Plan));
    }
} finally {
    pg.Client.prototype.query = originalQuery;
    await Promise.all([prisma.$disconnect(), explain.end()]);
}
