import type { StaffRole } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';

export function assertStaffPermissions<T extends { isActive: boolean; role: StaffRole }>(
    staff: T | null,
    roles: readonly StaffRole[] = [],
): asserts staff is T {
    if (!staff?.isActive)
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'The credentials or session are invalid.');
    if (roles.length > 0 && !roles.includes(staff.role)) {
        throw new HttpError(403, 'FORBIDDEN', 'You do not have permission for this operation.');
    }
}
