import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import { publishConversationChange } from './conversations.events.js';

type Actor = { kind: 'GUEST'; token: string } | { kind: 'STAFF'; staffId: string };
const publicFields = {
    id: true,
    displayName: true,
    status: true,
    messageCount: true,
    createdAt: true,
    updatedAt: true,
    expiresAt: true,
} satisfies Prisma.ConversationSelect;
const messageFields = {
    id: true,
    sequence: true,
    clientMessageId: true,
    sender: true,
    content: true,
    createdAt: true,
} satisfies Prisma.ChatMessageSelect;
function denied(): never {
    throw new HttpError(
        401,
        'CHAT_ACCESS_DENIED',
        'This chat session is unavailable. Start a new conversation.',
    );
}
function digest(token: string) {
    return createHash('sha256').update(token).digest('hex');
}
async function authorize(tx: Prisma.TransactionClient, id: string, actor: Actor, lock = false) {
    if (actor.kind === 'GUEST') {
        if (!/^hc1_[A-Za-z0-9_-]{43}$/.test(actor.token)) denied();
        if (lock)
            await tx.$queryRaw`SELECT id FROM conversations WHERE id=${id}::uuid AND token_hash=${digest(actor.token)} FOR UPDATE`;
        const rows = await tx.$queryRaw<
            { id: string }[]
        >`SELECT id FROM conversations WHERE id=${id}::uuid AND token_hash=${digest(actor.token)} AND expires_at > clock_timestamp()`;
        if (!rows.length) denied();
    } else {
        const [staff] = await tx.$queryRaw<
            { isActive: boolean; role: 'ADMIN' | 'RECEPTIONIST' }[]
        >`SELECT is_active AS "isActive",role FROM staff_users WHERE id=${actor.staffId}::uuid FOR SHARE`;
        assertStaffPermissions(staff ?? null, ['ADMIN', 'RECEPTIONIST']);
        if (lock) await tx.$queryRaw`SELECT id FROM conversations WHERE id=${id}::uuid FOR UPDATE`;
    }
    const row = await tx.conversation.findUnique({ where: { id }, select: publicFields });
    if (!row) {
        if (actor.kind === 'GUEST') denied();
        throw new HttpError(404, 'CHAT_NOT_FOUND', 'The conversation does not exist.');
    }
    return row;
}
export function createConversationService(database: PrismaClient) {
    return {
        async canType(conversationId: string, actor: Actor) {
            return database.$transaction(async (tx) => {
                const conversation = await authorize(tx, conversationId, actor);
                const [clock] = await tx.$queryRaw<
                    { now: Date }[]
                >`SELECT clock_timestamp() AS now`;
                return (
                    conversation.status === 'OPEN' &&
                    conversation.messageCount < 200 &&
                    conversation.expiresAt > clock.now
                );
            });
        },
        async authorizeGuestSubscription(conversationId: string, token: string) {
            return database.$transaction(async (tx) => {
                const conversation = await authorize(tx, conversationId, { kind: 'GUEST', token });
                const [clock] = await tx.$queryRaw<
                    { now: Date }[]
                >`SELECT clock_timestamp() AS now`;
                const remainingMs = conversation.expiresAt.getTime() - clock.now.getTime();
                if (remainingMs <= 0) denied();
                return {
                    conversationId: conversation.id,
                    expiresAt: conversation.expiresAt,
                    remainingMs,
                };
            });
        },
        async create(displayName: string) {
            const id = randomUUID();
            const token = `hc1_${randomBytes(32).toString('base64url')}`;
            await database.$executeRaw`WITH clock AS (SELECT date_trunc('milliseconds',clock_timestamp()) AS now)
                INSERT INTO conversations(id,token_hash,display_name,created_at,updated_at,expires_at)
                SELECT ${id}::uuid,${digest(token)},${displayName},now,now,now+INTERVAL '24 hours' FROM clock`;
            const conversation = await database.conversation.findUniqueOrThrow({
                where: { id },
                select: publicFields,
            });
            return { conversation, accessToken: token };
        },
        async list(status: 'OPEN' | 'CLOSED', cursor?: { at: string; id: string }) {
            const rows = await database.conversation.findMany({
                where: {
                    status,
                    messageCount: { gt: 0 },
                    ...(cursor
                        ? {
                              OR: [
                                  { updatedAt: { lt: new Date(cursor.at) } },
                                  { updatedAt: new Date(cursor.at), id: { lt: cursor.id } },
                              ],
                          }
                        : {}),
                },
                select: publicFields,
                orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
                take: 31,
            });
            const conversations = rows.slice(0, 30);
            const last = conversations.at(-1);
            const hasMore = rows.length > 30;
            return {
                conversations,
                hasMore,
                nextCursor: hasMore && last ? `${last.updatedAt.toISOString()}|${last.id}` : null,
            };
        },
        async read(id: string, actor: Actor, after: number) {
            return database.$transaction(
                async (tx) => {
                    const conversation = await authorize(tx, id, actor);
                    if (after > conversation.messageCount)
                        throw new HttpError(
                            422,
                            'CHAT_CURSOR_INVALID',
                            'The message cursor is outside this conversation.',
                        );
                    const rows = await tx.chatMessage.findMany({
                        where: { conversationId: id, sequence: { gt: after } },
                        select: messageFields,
                        orderBy: { sequence: 'asc' },
                        take: 51,
                    });
                    const messages = rows.slice(0, 50);
                    const [clock] = await tx.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
                    return {
                        conversation,
                        messages,
                        nextSequence: messages.at(-1)?.sequence ?? after,
                        hasMore: rows.length > 50,
                        canReply: Boolean(
                            clock &&
                            conversation.status === 'OPEN' &&
                            conversation.messageCount < 200 &&
                            conversation.expiresAt > clock.now,
                        ),
                    };
                },
                { isolationLevel: 'RepeatableRead' },
            );
        },
        async send(id: string, actor: Actor, input: { clientMessageId: string; content: string }) {
            const result = await database.$transaction(
                async (tx) => {
                    const conversation = await authorize(tx, id, actor, true);
                    const existing = await tx.chatMessage.findUnique({
                        where: {
                            conversationId_clientMessageId: {
                                conversationId: id,
                                clientMessageId: input.clientMessageId,
                            },
                        },
                    });
                    if (existing) {
                        if (
                            existing.content !== input.content ||
                            existing.sender !== actor.kind ||
                            existing.staffUserId !== (actor.kind === 'STAFF' ? actor.staffId : null)
                        )
                            throw new HttpError(
                                409,
                                'CHAT_SUBMISSION_CONFLICT',
                                'This message identifier was already used for different content.',
                            );
                        const message = await tx.chatMessage.findUniqueOrThrow({
                            where: { id: existing.id },
                            select: messageFields,
                        });
                        return { message };
                    }
                    const [clock] = await tx.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
                    if (
                        !clock ||
                        conversation.status !== 'OPEN' ||
                        conversation.expiresAt <= clock.now
                    )
                        throw new HttpError(
                            409,
                            'CHAT_CLOSED',
                            'This conversation is closed or expired.',
                        );
                    if (conversation.messageCount >= 200)
                        throw new HttpError(
                            409,
                            'CHAT_MESSAGE_LIMIT',
                            'This conversation has reached its message limit. Start a new conversation.',
                        );
                    const messageId = randomUUID();
                    const sequence = conversation.messageCount + 1;
                    await tx.$executeRaw`INSERT INTO chat_messages(id,conversation_id,sequence,client_message_id,sender,staff_user_id,content,created_at)
                    VALUES(${messageId}::uuid,${id}::uuid,${sequence},${input.clientMessageId}::uuid,${actor.kind}::chat_sender,${actor.kind === 'STAFF' ? actor.staffId : null}::uuid,${input.content},clock_timestamp())`;
                    // Wall-clock adjustments must not move inbox activity behind its previous timestamp.
                    await tx.$executeRaw`UPDATE conversations SET message_count=${sequence},updated_at=GREATEST(updated_at,clock_timestamp()) WHERE id=${id}::uuid`;
                    return {
                        message: await tx.chatMessage.findUniqueOrThrow({
                            where: { id: messageId },
                            select: messageFields,
                        }),
                    };
                },
                { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 10000 },
            );
            publishConversationChange(id);
            return result;
        },
        async close(id: string, actor: Actor) {
            const result = await database.$transaction(async (tx) => {
                await authorize(tx, id, actor, true);
                await tx.$executeRaw`UPDATE conversations SET status='CLOSED',updated_at=GREATEST(updated_at,clock_timestamp()) WHERE id=${id}::uuid`;
                return {
                    conversation: await tx.conversation.findUniqueOrThrow({
                        where: { id },
                        select: publicFields,
                    }),
                };
            });
            publishConversationChange(id);
            return result;
        },
    };
}
