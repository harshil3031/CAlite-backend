import { PrismaClient, Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // 1. Create Firm
        const trialEndsAt = new Date();
        trialEndsAt.setDate(trialEndsAt.getDate() + 14);

        const firm = await tx.firm.create({
            data: {
                name: 'Test CA Firm',
                subscriptionTier: 'trial',
                status: 'active',
                trialEndsAt: trialEndsAt,
                invoicePrefix: 'TESTC',
                contactEmail: 'admin@testca.com',
            },
        });

        console.log(`✅ Firm created: ${firm.name} (${firm.id})`);

        // 2. Create Admin User
        const passwordHash = await bcrypt.hash('Test@1234', 12);

        const user = await tx.user.create({
            data: {
                firmId: firm.id,
                email: 'admin@testca.com',
                fullName: 'Admin User',
                passwordHash: passwordHash,
                role: 'admin',
                isActive: true,
            },
        });

        console.log(`✅ User created: ${user.email} (${user.id})`);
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
