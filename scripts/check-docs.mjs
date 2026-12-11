import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(resolve(root, file), 'utf8');
const contract = JSON.parse(read('docs/openapi.json'));
const methods = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head']);
const normalize = (path) => path.replace(/:([A-Za-z0-9_]+)/g, '{$1}').replace(/\/$/, '') || '/';

function routeFiles(directory) {
    return readdirSync(resolve(root, directory), { withFileTypes: true }).flatMap((entry) => {
        const file = `${directory}/${entry.name}`;
        return entry.isDirectory() ? routeFiles(file) : file.endsWith('.routes.ts') ? [file] : [];
    });
}

function check(document) {
    const errors = [];
    const fail = (message) => errors.push(message);
    const sameSet = (actual, expected, label) => {
        for (const value of actual)
            if (!expected.has(value)) fail(`${label}: undocumented ${value}`);
        for (const value of expected) if (!actual.has(value)) fail(`${label}: stale ${value}`);
    };
    const dereference = (reference) => {
        if (!reference.startsWith('#/')) return undefined;
        return reference
            .slice(2)
            .split('/')
            .reduce((value, key) => value?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], document);
    };
    function walk(value) {
        if (!value || typeof value !== 'object') return;
        if ('$ref' in value && !dereference(value.$ref))
            fail(`Unresolved local reference: ${value.$ref}`);
        for (const child of Object.values(value)) walk(child);
    }
    walk(document);
    if (document.openapi !== '3.1.0') fail('Expected the OpenAPI 3.1 contract.');
    const operations = new Map();
    const documentedRoutes = new Set();
    for (const [path, item] of Object.entries(document.paths)) {
        for (const [method, operation] of Object.entries(item)) {
            if (!methods.has(method)) continue;
            const key = `${method.toUpperCase()} ${normalize(path)}`;
            documentedRoutes.add(key);
            if (!operation.operationId || operations.has(operation.operationId))
                fail(`Missing/duplicate operationId: ${key}`);
            operations.set(operation.operationId, operation);
            if (
                !operation.responses ||
                !Object.keys(operation.responses).some((status) => /^[23]\d\d$/.test(status))
            )
                fail(`Missing successful response: ${key}`);
            for (const requirement of operation.security ?? document.security ?? []) {
                for (const scheme of Object.keys(requirement)) {
                    if (!document.components.securitySchemes[scheme])
                        fail(`Unknown security scheme ${scheme}: ${key}`);
                }
            }
            const parameters = [...(item.parameters ?? []), ...(operation.parameters ?? [])]
                .map((parameter) => (parameter.$ref ? dereference(parameter.$ref) : parameter))
                .filter(Boolean);
            const placeholders = new Set(
                [...path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]),
            );
            const declared = new Set(
                parameters
                    .filter((parameter) => parameter.in === 'path')
                    .map((parameter) => parameter.name),
            );
            sameSet(placeholders, declared, `${key} path parameters`);
            if (
                parameters.some(
                    (parameter) => parameter.in === 'path' && parameter.required !== true,
                )
            )
                fail(`Optional path parameter: ${key}`);
        }
    }

    const app = read('backend/src/app.ts');
    const actualRoutes = new Set(
        [
            ...app.matchAll(
                /app\.(get|post|put|patch|delete|options|head)\(\s*'\/api\/v1([^']*)'/g,
            ),
        ].map((match) => `${match[1].toUpperCase()} ${normalize(match[2])}`),
    );
    const sources = document['x-route-sources'] ?? [];
    const files = routeFiles('backend/src/modules');
    sameSet(new Set(files), new Set(sources.map((source) => source.file)), 'Router source files');
    for (const file of files) {
        const content = read(file);
        const allRoutes = [
            ...content.matchAll(/\b\w+\.(get|post|put|patch|delete|options|head)\(\s*'([^']*)'/g),
        ];
        let covered = 0;
        for (const source of sources.filter((entry) => entry.file === file)) {
            let scope = content;
            if (source.export) {
                const start = content.indexOf(`export function ${source.export}(`);
                if (start < 0) {
                    fail(`Missing exported router factory: ${source.export}`);
                    continue;
                }
                const end = content.indexOf('export function ', start + 16);
                scope = content.slice(start, end < 0 ? undefined : end);
                if (!app.includes(`${source.export}(`))
                    fail(`Router factory not used in app: ${source.export}`);
            } else if (!app.includes(source.router))
                fail(`Router not used in app: ${source.router}`);
            const binding =
                source.export === 'createBookingRoute'
                    ? 'bookingRouter'
                    : (source.export ?? source.router);
            const mountPattern = new RegExp(
                `app\\.use\\(\\s*'/api/v1${source.mount}',\\s*${binding}\\b`,
            );
            if (!mountPattern.test(app))
                fail(`Router binding not found in app: ${source.mount} -> ${binding}`);
            const pattern = new RegExp(
                `\\b${source.router}\\.(get|post|put|patch|delete|options|head)\\(\\s*'([^']*)'`,
                'g',
            );
            const routes = [...scope.matchAll(pattern)];
            covered += routes.length;
            for (const match of routes) {
                const key = `${match[1].toUpperCase()} ${normalize(source.mount + (match[2] === '/' ? '' : match[2]))}`;
                if (actualRoutes.has(key)) fail(`Duplicate source route: ${key}`);
                actualRoutes.add(key);
            }
        }
        if (allRoutes.length !== covered)
            fail(`Uncovered router scope in ${file}: ${covered}/${allRoutes.length}`);
    }
    sameSet(actualRoutes, documentedRoutes, 'API operations');

    const stories = new Set(read('docs/hotel-business-specification.md').match(/\bUS-\d{2}\b/g));
    const mappedStories = new Set();
    const screens = document['x-ui-screens'] ?? [];
    const actualScreens = new Set(
        [...read('frontend/src/router/index.ts').matchAll(/path:\s*'([^']*)'/g)].map(
            (match) => match[1],
        ),
    );
    sameSet(
        actualScreens,
        new Set(screens.filter((screen) => screen.kind === 'screen').map((screen) => screen.route)),
        'Vue routes',
    );
    const screenIds = new Set();
    const use = new Map([...operations.keys()].map((id) => [id, new Set()]));
    function record(operationId, feature) {
        if (!use.has(operationId)) fail(`Unknown operation ${operationId} in ${feature}`);
        else use.get(operationId).add(feature);
    }
    for (const screen of screens) {
        if (screenIds.has(screen.id)) fail(`Duplicate screen: ${screen.id}`);
        screenIds.add(screen.id);
        if (!existsSync(resolve(root, screen.source)))
            fail(`Missing UI/platform source: ${screen.source}`);
        for (const id of screen.sharedOperationIds ?? []) record(id, `${screen.id}:session`);
        const featureIds = new Set();
        for (const feature of screen.features ?? []) {
            if (featureIds.has(feature.id)) fail(`Duplicate feature: ${screen.id}:${feature.id}`);
            featureIds.add(feature.id);
            if (!feature.operationIds?.length && !(feature.localOnly && feature.localBehavior))
                fail(`Unmapped feature: ${screen.id}:${feature.id}`);
            for (const id of feature.operationIds ?? []) record(id, `${screen.id}:${feature.id}`);
            for (const story of feature.userStories ?? []) {
                if (!stories.has(story)) fail(`Unknown user story: ${story}`);
                mappedStories.add(story);
            }
        }
    }
    sameSet(stories, mappedStories, 'Product story coverage');
    for (const [id, operation] of operations) {
        const features = use.get(id);
        if (!features.size) fail(`No UI/platform consumer: ${id}`);
        sameSet(features, new Set(operation['x-ui-features'] ?? []), `${id} reverse UI mapping`);
        for (const story of operation['x-user-stories'] ?? [])
            if (!stories.has(story)) fail(`Unknown operation story: ${id}/${story}`);
    }
    const realtime = document['x-realtime'];
    if (!realtime) fail('Missing realtime contract.');
    else {
        const source = read(realtime.source);
        const eventInterface = source.match(/interface ServerEvents\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
        const serverEvents = new Set(
            [...eventInterface.matchAll(/'([^']+)'\s*:/g)].map((match) => match[1]),
        );
        const documentedEvents = new Set(Object.keys(realtime.events ?? {}));
        sameSet(serverEvents, documentedEvents, 'Realtime server events');
        const clientEvents = new Set(
            [...read(realtime.clientSource).matchAll(/socket\.on\('([^']+)'/g)]
                .map((match) => match[1])
                .filter((name) => name.includes(':')),
        );
        sameSet(clientEvents, documentedEvents, 'Realtime client events');
        const clientInterface =
            source.match(/interface ClientEvents\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
        const incomingEvents = new Set(
            [...clientInterface.matchAll(/'([^']+)'\s*:/g)].map((match) => match[1]),
        );
        const documentedClientEvents = new Set(Object.keys(realtime.clientEvents ?? {}));
        sameSet(incomingEvents, documentedClientEvents, 'Realtime incoming events');
        const clientEmits = new Set(
            [
                ...read(realtime.clientSource).matchAll(/socket(?:\.volatile)?\.emit\('([^']+)'/g),
            ].map((match) => match[1]),
        );
        sameSet(clientEmits, documentedClientEvents, 'Realtime emitted client events');
        if (realtime.path !== '/socket.io/') fail('Unexpected realtime transport path.');
    }
    return {
        errors,
        operations: operations.size,
        screens: actualScreens.size,
        schemas: Object.keys(document.components.schemas).length,
    };
}

const result = check(contract);
if (result.errors.length) {
    for (const error of result.errors) console.error(`- ${error}`);
    process.exitCode = 1;
} else {
    console.log(
        `Documentation coverage passed: ${result.operations} operations, ${result.screens} routed screens, ${result.schemas} schemas; widget/platform and user-story mappings included.`,
    );
    if (process.argv.includes('--self-test')) {
        const missingOperation = structuredClone(contract);
        delete missingOperation.paths['/health'].get;
        assert(
            check(missingOperation).errors.some((error) =>
                error.includes('undocumented GET /health'),
            ),
        );
        const missingScreen = structuredClone(contract);
        missingScreen['x-ui-screens'] = missingScreen['x-ui-screens'].filter(
            (screen) => screen.id !== 'home',
        );
        assert(
            check(missingScreen).errors.some((error) =>
                error.includes('Vue routes: undocumented /'),
            ),
        );
        const brokenReference = structuredClone(contract);
        brokenReference.components.schemas.Error = { $ref: '#/components/schemas/DoesNotExist' };
        assert(
            check(brokenReference).errors.some((error) =>
                error.includes('Unresolved local reference'),
            ),
        );
        const missingEvent = structuredClone(contract);
        delete missingEvent['x-realtime'].events['chat:ready'];
        assert(
            check(missingEvent).errors.some((error) =>
                error.includes('Realtime server events: undocumented chat:ready'),
            ),
        );
        console.log(
            'Negative self-checks passed: missing operation, missing screen, broken reference, missing realtime event. No files were mutated.',
        );
    }
    console.log(
        'Static inventory check only; HTTP behavior, schema semantics and browser rendering require separate verification.',
    );
}
