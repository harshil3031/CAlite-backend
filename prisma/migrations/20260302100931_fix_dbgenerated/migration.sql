/*
  Warnings:

  - Made the column `name_lower` on table `firms` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterTable
ALTER TABLE "firms" ALTER COLUMN "name_lower" SET NOT NULL;
