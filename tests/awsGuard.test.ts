import { describe, it, expect } from 'vitest';
import {
  executeSafeReadOnlyOperation,
  isOperationApproved,
  BlockedOperationError,
  APPROVED_READ_ONLY_OPERATIONS
} from '../server/security/awsGuard.js';

describe('AWS Read-Only Security Guard', () => {
  it('should allow explicitly approved read-only operations', async () => {
    expect(isOperationApproved('GetCostAndUsage')).toBe(true);
    expect(isOperationApproved('GetCallerIdentity')).toBe(true);
    expect(isOperationApproved('DescribeInstances')).toBe(true);
    expect(isOperationApproved('ListBuckets')).toBe(true);

    const result = await executeSafeReadOnlyOperation('GetCostAndUsage', async () => {
      return { cost: 100 };
    });
    expect(result).toEqual({ cost: 100 });
  });

  it('should strictly reject AWS write/mutation operations with BlockedOperationError', async () => {
    const forbiddenOps = [
      'StopInstances',
      'TerminateInstances',
      'StartInstances',
      'CreateBucket',
      'DeleteBucket',
      'PutObject',
      'ModifyDBInstance',
      'DeleteDBInstance',
      'CreateUser',
      'AttachRolePolicy',
      'RebootInstances',
      'UpdateStack',
      'AuthorizeSecurityGroupIngress'
    ];

    for (const op of forbiddenOps) {
      expect(isOperationApproved(op)).toBe(false);

      await expect(
        executeSafeReadOnlyOperation(op, async () => {
          return 'should never run';
        })
      ).rejects.toThrow(BlockedOperationError);
    }
  });

  it('should reject unlisted operations even if not explicitly matching the mutation regex', async () => {
    const unapprovedOp = 'SomeArbitraryUnapprovedAWSMethod';
    expect(isOperationApproved(unapprovedOp)).toBe(false);

    await expect(
      executeSafeReadOnlyOperation(unapprovedOp, async () => {
        return 'danger';
      })
    ).rejects.toThrow(BlockedOperationError);
  });

  it('verifies that all items in APPROVED_READ_ONLY_OPERATIONS are read-only prefixes', () => {
    // AssumeRole is the single, deliberate exception: it only returns temporary credentials for a
    // read-only role in a linked account, and every call made with them goes through this guard too.
    const EXCEPTIONS = new Set(['AssumeRole']);
    for (const op of APPROVED_READ_ONLY_OPERATIONS) {
      const isReadOnly = op.startsWith('Get') || op.startsWith('Describe') || op.startsWith('List') || op.startsWith('Lookup');
      expect(isReadOnly || EXCEPTIONS.has(op)).toBe(true);
    }
    expect(Array.from(APPROVED_READ_ONLY_OPERATIONS).filter(op => !/^(Get|Describe|List|Lookup)/.test(op))).toEqual(['AssumeRole']);
  });

  it('does not print normal answers (bucket without tags, disabled region, unreachable region)', async () => {
    const { isExpectedAwsError } = await import('../server/security/awsGuard.js');
    expect(isExpectedAwsError('GetBucketTagging', { name: 'NoSuchTagSet', message: 'The TagSet does not exist' })).toBe(true);
    expect(isExpectedAwsError('DescribeDBInstances', { name: 'InvalidClientTokenId', message: 'The security token included in the request is invalid.' })).toBe(true);
    expect(isExpectedAwsError('DescribeInstances', { name: 'Error', message: 'connect ETIMEDOUT 99.82.136.87:443' })).toBe(true);
    // the same errors on other calls are real problems and are still printed
    expect(isExpectedAwsError('GetCostAndUsage', { name: 'InvalidClientTokenId', message: 'The security token included in the request is invalid.' })).toBe(false);
    expect(isExpectedAwsError('GetBucketTagging', { name: 'AccessDenied', message: 'Access Denied' })).toBe(false);
  });
});
