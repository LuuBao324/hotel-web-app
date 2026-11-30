export interface HealthResponse {
    status: string;
    service: string;
}

export async function getApiHealth(): Promise<HealthResponse> {
    const response = await fetch('/api/v1/health', {
        signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
        throw new Error('The API did not return a successful response.');
    }

    const data: unknown = await response.json();

    if (
        typeof data !== 'object' ||
        data === null ||
        !('status' in data) ||
        typeof data.status !== 'string' ||
        !('service' in data) ||
        typeof data.service !== 'string'
    ) {
        throw new Error('The API returned an unexpected health response.');
    }

    return { status: data.status, service: data.service };
}
