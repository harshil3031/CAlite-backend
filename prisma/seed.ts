import { PrismaClient, Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // 1. Create Firm
        const trialEndsAt = new Date();
        trialEndsAt.setDate(trialEndsAt.getDate() + 14);

        let firm = await tx.firm.findFirst({
            where: { contactEmail: 'admin@testca.com' }
        });

        if (!firm) {
            firm = await tx.firm.create({
                data: {
                    name: 'Test CA Firm',
                    subscriptionTier: 'trial',
                    status: 'active',
                    trialEndsAt: trialEndsAt,
                    invoicePrefix: 'TESTC',
                    contactEmail: 'admin@testca.com',
                },
            });
        }
        console.log(`✅ Firm generated/checked: ${firm.name} (${firm.id})`);

        // 2. Create Admin User
        const passwordHash = await bcrypt.hash('Test@1234', 12);

        const user = await tx.user.upsert({
            where: { email: 'admin@testca.com' },
            update: { passwordHash, role: 'admin' },
            create: {
                firmId: firm.id,
                email: 'admin@testca.com',
                fullName: 'Admin User',
                passwordHash: passwordHash,
                role: 'admin',
                isActive: true,
            },
        });

        console.log(`✅ User UPSERTED: ${user.email} (${user.id})`);

        // 3. Create Super Admin User
        const superAdmin = await tx.user.upsert({
            where: { email: 'superadmin@calite.com' },
            update: { passwordHash, role: 'super_admin', firmId: null },
            create: {
                email: 'superadmin@calite.com',
                fullName: 'Super Admin',
                passwordHash: (await bcrypt.hash('Admin@123', 12)).toString(),
                role: 'super_admin',
                isActive: true,
                firmId: null, // Super admins don't necessarily belong to a CA firm
            },
        });

        console.log(`✅ Super Admin UPSERTED: ${superAdmin.email} (${superAdmin.id})`);
    });
}

main()
    .catch((e) => {
        console.error('Seed failed:', e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
