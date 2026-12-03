-- CreateEnum
CREATE TYPE "AgentRole" AS ENUM ('GENERAL', 'CODE');

-- CreateEnum
CREATE TYPE "AgentRunKind" AS ENUM ('GENERAL', 'CODE');

-- CreateEnum
CREATE TYPE "RepositoryProvider" AS ENUM ('GITHUB');

-- CreateEnum
CREATE TYPE "PullRequestState" AS ENUM ('OPEN', 'CLOSED', 'MERGED');

-- CreateEnum
CREATE TYPE "PullRequestChecks" AS ENUM ('NONE', 'PENDING', 'SUCCESS', 'FAILURE');

-- CreateEnum
CREATE TYPE "PullRequestReview" AS ENUM ('NONE', 'APPROVED', 'CHANGES_REQUESTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AgentRunTrigger" ADD VALUE 'AUTOMATION';
ALTER TYPE "AgentRunTrigger" ADD VALUE 'PR_FEEDBACK';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "EntityType" ADD VALUE 'REPOSITORY';
ALTER TYPE "EntityType" ADD VALUE 'PULL_REQUEST';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'PULL_REQUEST_READY';

-- AlterTable
ALTER TABLE "agent_profiles" ADD COLUMN     "ownerId" UUID,
ADD COLUMN     "role" "AgentRole" NOT NULL DEFAULT 'GENERAL';

-- AlterTable
ALTER TABLE "agent_runs" ADD COLUMN     "branch" TEXT,
ADD COLUMN     "followUpOfId" UUID,
ADD COLUMN     "kind" "AgentRunKind" NOT NULL DEFAULT 'GENERAL',
ADD COLUMN     "noFixReason" TEXT,
ADD COLUMN     "repositoryId" UUID;

-- CreateTable
CREATE TABLE "repositories" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "provider" "RepositoryProvider" NOT NULL DEFAULT 'GITHUB',
    "fullName" TEXT NOT NULL,
    "fullNameLower" TEXT NOT NULL,
    "defaultBranch" TEXT NOT NULL DEFAULT 'main',
    "description" TEXT,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "archivedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "repositories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_repositories" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "repositoryId" UUID NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_repositories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pull_requests" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "repositoryId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "state" "PullRequestState" NOT NULL DEFAULT 'OPEN',
    "draft" BOOLEAN NOT NULL DEFAULT false,
    "headBranch" TEXT NOT NULL,
    "headSha" TEXT,
    "baseBranch" TEXT,
    "authorLogin" TEXT,
    "checks" "PullRequestChecks" NOT NULL DEFAULT 'NONE',
    "review" "PullRequestReview" NOT NULL DEFAULT 'NONE',
    "additions" INTEGER,
    "deletions" INTEGER,
    "changedFiles" INTEGER,
    "workItemId" UUID,
    "agentRunId" UUID,
    "followUpCount" INTEGER NOT NULL DEFAULT 0,
    "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "mergedAt" TIMESTAMPTZ(3),
    "closedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pull_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "repositories_workspaceId_fullNameLower_key" ON "repositories"("workspaceId", "fullNameLower");

-- CreateIndex
CREATE INDEX "project_repositories_repositoryId_idx" ON "project_repositories"("repositoryId");

-- CreateIndex
CREATE UNIQUE INDEX "project_repositories_projectId_repositoryId_key" ON "project_repositories"("projectId", "repositoryId");

-- CreateIndex
CREATE INDEX "pull_requests_workItemId_idx" ON "pull_requests"("workItemId");

-- CreateIndex
CREATE INDEX "pull_requests_repositoryId_headBranch_idx" ON "pull_requests"("repositoryId", "headBranch");

-- CreateIndex
CREATE INDEX "pull_requests_workspaceId_state_idx" ON "pull_requests"("workspaceId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "pull_requests_repositoryId_number_key" ON "pull_requests"("repositoryId", "number");

-- CreateIndex
CREATE INDEX "agent_profiles_workspaceId_role_idx" ON "agent_profiles"("workspaceId", "role");

-- CreateIndex
CREATE INDEX "agent_runs_repositoryId_branch_idx" ON "agent_runs"("repositoryId", "branch");

-- AddForeignKey
ALTER TABLE "agent_profiles" ADD CONSTRAINT "agent_profiles_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "repositories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_followUpOfId_fkey" FOREIGN KEY ("followUpOfId") REFERENCES "agent_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repositories" ADD CONSTRAINT "repositories_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_repositories" ADD CONSTRAINT "project_repositories_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_repositories" ADD CONSTRAINT "project_repositories_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pull_requests" ADD CONSTRAINT "pull_requests_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pull_requests" ADD CONSTRAINT "pull_requests_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pull_requests" ADD CONSTRAINT "pull_requests_workItemId_fkey" FOREIGN KEY ("workItemId") REFERENCES "work_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pull_requests" ADD CONSTRAINT "pull_requests_agentRunId_fkey" FOREIGN KEY ("agentRunId") REFERENCES "agent_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
