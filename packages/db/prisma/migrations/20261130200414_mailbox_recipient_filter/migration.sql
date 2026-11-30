-- CreateEnum
CREATE TYPE "MailRecipientFilter" AS ENUM ('ALL', 'ONLY', 'EXCEPT');

-- AlterTable
ALTER TABLE "mailboxes" ADD COLUMN     "recipientAddresses" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "recipientFilter" "MailRecipientFilter" NOT NULL DEFAULT 'ALL';
