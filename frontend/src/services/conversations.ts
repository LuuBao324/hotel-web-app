import { StaffApiError } from './staff-api.ts';
import { createChatRealtime, type ChatConnection, type TypingNotice } from './chat-realtime.ts';
export interface Conversation {
    id: string;
    displayName: string;
    status: 'OPEN' | 'CLOSED';
    messageCount: number;
    createdAt: string;
    updatedAt: string;
    expiresAt: string;
}
export interface ChatMessage {
    id: string;
    sequence: number;
    clientMessageId: string;
    sender: 'GUEST' | 'STAFF' | 'ASSISTANT';
    content: string;
    createdAt: string;
}
export interface ConversationRead {
    conversation: Conversation;
    messages: ChatMessage[];
    nextSequence: number;
    hasMore: boolean;
    canReply: boolean;
}
export class ChatError extends StaffApiError {
    readonly code: string;
    constructor(status: number, code: string, message: string) {
        super(status, message);
        this.code = code;
    }
}
export function chatMessageWasRejected(value: unknown): boolean {
    return (
        value instanceof ChatError &&
        [
            'CHAT_CLOSED',
            'CHAT_MESSAGE_LIMIT',
            'CHAT_SUBMISSION_CONFLICT',
            'VALIDATION_ERROR',
        ].includes(value.code)
    );
}
export function pendingMessageDelivered(
    messages: readonly ChatMessage[],
    pending: { id: string; content: string } | null,
    sender: 'GUEST' | 'STAFF',
): boolean {
    return Boolean(
        pending &&
        messages.some(
            (message) =>
                message.clientMessageId === pending.id &&
                message.content === pending.content &&
                message.sender === sender,
        ),
    );
}
function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function uuid(value: unknown): value is string {
    return typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}
function timestamp(value: unknown): value is string {
    return typeof value === 'string' && Number.isFinite(Date.parse(value));
}
function invalid(): never {
    throw new ChatError(
        0,
        'INVALID_RESPONSE',
        'The chat response could not be read. Please try again.',
    );
}
export function parseConversation(value: unknown): Conversation {
    if (
        !record(value) ||
        !uuid(value.id) ||
        typeof value.displayName !== 'string' ||
        !value.displayName.trim() ||
        value.displayName.length > 80 ||
        (value.status !== 'OPEN' && value.status !== 'CLOSED') ||
        typeof value.messageCount !== 'number' ||
        !Number.isInteger(value.messageCount) ||
        value.messageCount < 0 ||
        value.messageCount > 200 ||
        !timestamp(value.createdAt) ||
        !timestamp(value.updatedAt) ||
        !timestamp(value.expiresAt)
    )
        return invalid();
    return {
        id: value.id,
        displayName: value.displayName,
        status: value.status,
        messageCount: value.messageCount,
        createdAt: value.createdAt,
        updatedAt: value.updatedAt,
        expiresAt: value.expiresAt,
    };
}
export function parseChatMessage(value: unknown): ChatMessage {
    if (
        !record(value) ||
        !uuid(value.id) ||
        !uuid(value.clientMessageId) ||
        typeof value.sequence !== 'number' ||
        !Number.isInteger(value.sequence) ||
        value.sequence < 1 ||
        value.sequence > 200 ||
        typeof value.content !== 'string' ||
        !value.content.trim() ||
        value.content.length > 2000 ||
        !timestamp(value.createdAt)
    )
        return invalid();
    const sender = value.sender;
    if (sender !== 'GUEST' && sender !== 'STAFF' && sender !== 'ASSISTANT') return invalid();
    return {
        id: value.id,
        clientMessageId: value.clientMessageId,
        sequence: value.sequence,
        sender,
        content: value.content,
        createdAt: value.createdAt,
    };
}
export function parseConversationRead(value: unknown, after: number): ConversationRead {
    if (
        !record(value) ||
        !Array.isArray(value.messages) ||
        value.messages.length > 50 ||
        typeof value.hasMore !== 'boolean' ||
        typeof value.canReply !== 'boolean'
    )
        return invalid();
    const conversation = parseConversation(value.conversation);
    const messages = value.messages.map(parseChatMessage);
    const nextSequence = messages.at(-1)?.sequence ?? after;
    if (
        messages.some((message, index) => message.sequence !== after + index + 1) ||
        value.nextSequence !== nextSequence ||
        nextSequence > conversation.messageCount ||
        value.hasMore !== nextSequence < conversation.messageCount ||
        (value.canReply && conversation.status !== 'OPEN')
    )
        return invalid();
    return {
        conversation,
        messages,
        nextSequence,
        hasMore: value.hasMore,
        canReply: value.canReply,
    };
}
async function request(path: string, token?: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(`/api/v1${path}`, {
            method: body === undefined ? 'GET' : 'POST',
            credentials: 'omit',
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
            headers: {
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            signal: AbortSignal.timeout(20000),
        });
    } catch {
        throw new ChatError(
            0,
            'NETWORK_ERROR',
            'Chat could not be reached. A message may still have been saved; retry keeps the same message identifier.',
        );
    }
    let payload: unknown;
    try {
        payload = await response.json();
    } catch {
        if (!response.ok)
            throw new ChatError(response.status, 'REQUEST_FAILED', 'The chat request failed.');
        return invalid();
    }
    if (!response.ok) {
        const code =
            record(payload) && typeof payload.code === 'string' ? payload.code : 'REQUEST_FAILED';
        const messages: Record<string, string> = {
            CHAT_CLOSED: 'This conversation is closed or expired.',
            CHAT_MESSAGE_LIMIT: 'This conversation has reached its message limit.',
            CHAT_SUBMISSION_CONFLICT: 'This submission belongs to a different message.',
            RATE_LIMITED: 'Too many chat requests. Try again later.',
            VALIDATION_ERROR: 'Enter a name and a message within the allowed lengths.',
            CHAT_ACCESS_DENIED: 'This chat session has ended. Start a new conversation.',
        };
        throw new ChatError(
            response.status,
            code,
            messages[code] ?? 'The chat request failed. Please try again.',
        );
    }
    if (!record(payload)) return invalid();
    return payload.data;
}
export async function chatCapabilities() {
    try {
        const body = await request('/conversations/status');
        if (record(body)) {
            return { staff: body.enabled === true, assistant: body.assistantEnabled === true };
        }
    } catch {
        // A feature discovery failure keeps the chat launcher hidden.
    }
    return { staff: false, assistant: false };
}
export async function chatCapability(): Promise<boolean> {
    return (await chatCapabilities()).staff;
}
export interface AssistantReply {
    answer: string;
    needsStaff?: boolean;
    to?: { path: string; query?: Record<string, string> };
}
export async function askHotelAssistant(question: string): Promise<AssistantReply> {
    const result = await request('/assistant/questions', undefined, { question });
    if (!record(result) || typeof result.answer !== 'string') return invalid();
    const { answer, action } = result;
    if (action === null) return { answer };
    if (!record(action)) return invalid();
    if (action.kind === 'staff_handoff') return { answer, needsStaff: true };
    if (action.kind === 'manage_booking') return { answer, to: { path: '/my-reservations' } };
    if (
        action.kind !== 'availability' ||
        typeof action.checkIn !== 'string' ||
        typeof action.checkOut !== 'string' ||
        typeof action.guests !== 'number'
    )
        return invalid();
    return {
        answer,
        to: {
            path: '/',
            query: {
                checkIn: action.checkIn,
                checkOut: action.checkOut,
                guests: String(action.guests),
            },
        },
    };
}
export function createGuestChatClient() {
    let id = '';
    let token = '';
    let generation = 0;
    let updates: ReturnType<typeof createChatRealtime> | undefined;
    function access() {
        if (!id || !token)
            throw new ChatError(401, 'CHAT_ACCESS_DENIED', 'Start a conversation first.');
        return { id, token };
    }
    return {
        async start(displayName: string) {
            const version = generation;
            const value = await request('/conversations', undefined, { displayName });
            if (version !== generation)
                throw new ChatError(409, 'CHAT_CHANGED', 'The chat session changed.');
            if (
                !record(value) ||
                typeof value.accessToken !== 'string' ||
                !/^hc1_[A-Za-z0-9_-]{43}$/.test(value.accessToken)
            )
                return invalid();
            const conversation = parseConversation(value.conversation);
            updates?.stop();
            id = conversation.id;
            token = value.accessToken;
            return conversation;
        },
        subscribeUpdates(
            changed: () => void,
            status: (value: ChatConnection) => void,
            typingChanged: (notice: TypingNotice) => void = () => {},
        ) {
            const session = access();
            updates?.stop();
            updates = createChatRealtime(
                async () => ({ kind: 'GUEST', conversationId: session.id, token: session.token }),
                (id) => {
                    if (!id || id === session.id) changed();
                },
                status,
                undefined,
                (notice) => {
                    if (notice.conversationId === session.id && notice.sender === 'STAFF')
                        typingChanged(notice);
                },
            );
            const subscription = updates;
            return () => subscription.stop();
        },
        typing(typing: boolean) {
            if (id) updates?.typing(id, typing);
        },
        async read(after: number) {
            const session = access();
            const value = await request(
                `/conversations/${session.id}/messages?after=${after}`,
                session.token,
            );
            const result = parseConversationRead(value, after);
            if (result.conversation.id !== session.id) return invalid();
            return result;
        },
        async send(clientMessageId: string, content: string) {
            const session = access();
            const value = await request(`/conversations/${session.id}/messages`, session.token, {
                clientMessageId,
                content,
            });
            if (!record(value)) return invalid();
            const message = parseChatMessage(value.message);
            if (
                message.clientMessageId !== clientMessageId ||
                message.content !== content ||
                message.sender !== 'GUEST'
            )
                return invalid();
            return message;
        },
        async close() {
            const session = access();
            const value = await request(`/conversations/${session.id}/close`, session.token, {});
            if (!record(value)) return invalid();
            const closed = parseConversation(value.conversation);
            if (closed.id !== session.id || closed.status !== 'CLOSED') return invalid();
            return closed;
        },
        reset() {
            updates?.stop();
            generation++;
            id = '';
            token = '';
        },
    };
}
export const staffConversationsApi = {
    async list(token: string, status: 'OPEN' | 'CLOSED', cursor?: string) {
        const query = new URLSearchParams({ status, ...(cursor ? { cursor } : {}) });
        const value = await request(`/staff/conversations?${query}`, token);
        if (
            !record(value) ||
            !Array.isArray(value.conversations) ||
            value.conversations.length > 30 ||
            typeof value.hasMore !== 'boolean' ||
            !(
                value.nextCursor === null ||
                (typeof value.nextCursor === 'string' && value.nextCursor.length === 61)
            ) ||
            value.hasMore !== (value.nextCursor !== null)
        )
            return invalid();
        return {
            conversations: value.conversations.map(parseConversation),
            hasMore: value.hasMore,
            nextCursor: value.nextCursor,
        };
    },
    async read(token: string, id: string, after = 0) {
        const value = await request(
            `/staff/conversations/${encodeURIComponent(id)}/messages?after=${after}`,
            token,
        );
        const result = parseConversationRead(value, after);
        if (result.conversation.id !== id) return invalid();
        return result;
    },
    async send(token: string, id: string, clientMessageId: string, content: string) {
        const value = await request(
            `/staff/conversations/${encodeURIComponent(id)}/messages`,
            token,
            { clientMessageId, content },
        );
        if (!record(value)) return invalid();
        const message = parseChatMessage(value.message);
        if (
            message.clientMessageId !== clientMessageId ||
            message.content !== content ||
            message.sender !== 'STAFF'
        )
            return invalid();
        return message;
    },
    async close(token: string, id: string) {
        const value = await request(
            `/staff/conversations/${encodeURIComponent(id)}/close`,
            token,
            {},
        );
        if (!record(value)) return invalid();
        const closed = parseConversation(value.conversation);
        if (closed.id !== id || closed.status !== 'CLOSED') return invalid();
    },
};
