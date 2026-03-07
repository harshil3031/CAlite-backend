import { Prisma } from '@prisma/client';
import { apiDb } from '../repositories/prisma.client.js';

/**
 * Wraps Prisma queries in a transaction with RLS context set.
 * 
 * For firm-scoped queries, sets app.current_firm_id to enable row-level security.
 * For super_admin (firmId = null), skips SET LOCAL — RLS bypass via role.
 * 
 * Two layers of defence:
 * 1. RLS database policies (Layer 1)
 * 2. Application-level where: { firmId } filtering (Layer 2)
 * 
 * @param firmId - The firm UUID or null for super_admin
 * @param fn - Callback receiving the Prisma transaction client
 * @returns Result from the callback function
 * 
 * @example
 * const clients = await withTenant(firmId, (tx) =>
 *   tx.client.findMany({
 *     where: { firmId }, // defence-in-depth
 *   })
 * )
 */
export async function withTenant<T>(
  firmId: string | null,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return apiDb.$transaction(async (tx) => {
    if (firmId) {
      // SET LOCAL — scoped to this transaction only
      // Cleared automatically on COMMIT
      // Use set_config to set the local variable with a parameter
      await tx.$executeRaw`
        SELECT set_config('app.current_firm_id', ${firmId}, true)
      `
    }
    // super_admin: firmId is null
    // no SET LOCAL → RLS bypass (requires calite_super_admin role in production)
    return fn(tx)
  })
}
