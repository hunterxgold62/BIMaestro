-- Execute once both Workers support the paid storage ceiling.
UPDATE quota_policy SET r2_bytes_limit = 100000000000
WHERE id = 1 AND enabled = 1 AND scope = 'account' AND r2_bytes_limit = 10000000000
RETURNING r2_bytes_limit;
