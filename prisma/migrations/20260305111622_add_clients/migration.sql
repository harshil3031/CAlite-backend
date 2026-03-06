-- CreateTable
CREATE TABLE "clients" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "firm_id" UUID NOT NULL,
    "pan" VARCHAR(10) NOT NULL,
    "entity_type" VARCHAR(20) NOT NULL,
    "gstin" VARCHAR(15),
    "full_name" VARCHAR(200) NOT NULL,
    "mobile" VARCHAR(15),
    "email" VARCHAR(255),
    "address" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "deactivated_at" TIMESTAMPTZ,
    "deactivated_by" UUID,
    "created_by" UUID NOT NULL,
    "updated_by" UUID,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "deleted_at" TIMESTAMPTZ,
    "deleted_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clients_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_firm_pan" ON "clients"("firm_id", "pan");

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_firm_id_fkey" FOREIGN KEY ("firm_id") REFERENCES "firms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_deactivated_by_fkey" FOREIGN KEY ("deactivated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddCheckConstraints
ALTER TABLE "clients" ADD CONSTRAINT "clients_pan_format_check" CHECK (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]{1}$');
ALTER TABLE "clients" ADD CONSTRAINT "clients_pan_upper_check" CHECK (pan = UPPER(pan));
ALTER TABLE "clients" ADD CONSTRAINT "clients_entity_type_check" CHECK (entity_type IN ('Individual', 'Proprietorship', 'Partnership', 'LLP', 'Pvt Ltd', 'Public Ltd', 'Trust', 'HUF'));
ALTER TABLE "clients" ADD CONSTRAINT "clients_gstin_check" CHECK (gstin IS NULL OR (gstin ~ '^[A-Z0-9]{15}$' AND gstin = UPPER(gstin) AND substring(gstin, 3, 10) = pan));
