export function accountUsageQuery(account, now) {
  const recent = new Date(now.getTime() - 48 * 3600000).toISOString();
  const month = new Date(now.getTime() - 31 * 86400000 + 60000).toISOString();
  return `{viewer{accounts(filter:{accountTag:"${account}"}){
   r2OperationsAdaptiveGroups(limit:1000,filter:{datetime_geq:"${month}",datetime_lt:"${now.toISOString()}"}){dimensions{actionType}sum{requests}}
   r2StorageAdaptiveGroups(limit:1000,filter:{datetime_geq:"${month}",datetime_lt:"${now.toISOString()}"}){dimensions{bucketName storageClass}max{payloadSize metadataSize objectCount}}
   workersInvocationsAdaptive(limit:1000,filter:{datetime_geq:"${recent}",datetime_lt:"${now.toISOString()}"}){sum{requests errors}}
   d1AnalyticsAdaptiveGroups(limit:1000,filter:{datetime_geq:"${recent}",datetime_lt:"${now.toISOString()}"}){sum{rowsRead rowsWritten}}
  }}}`;
}

const classA = new Set(['ListBuckets','PutBucket','ListObjects','PutObject','CopyObject','CompleteMultipartUpload','CreateMultipartUpload','LifecycleStorageTierTransition','ListMultipartUploads','UploadPart','UploadPartCopy','ListParts','PutBucketEncryption','PutBucketCors','PutBucketLifecycleConfiguration']);
const classB = new Set(['HeadBucket','HeadObject','GetObject','UsageSummary','GetBucketEncryption','GetBucketLocation','GetBucketCors','GetBucketLifecycleConfiguration']);
const free = new Set(['DeleteObject','DeleteObjects','DeleteBucket','AbortMultipartUpload']);
function integer(value) { if(!Number.isSafeInteger(value)||value<0)throw new Error('Invalid metric'); return value; }

export function summarizeAccountUsage(usage) {
  for (const key of ['r2OperationsAdaptiveGroups','r2StorageAdaptiveGroups','workersInvocationsAdaptive','d1AnalyticsAdaptiveGroups'])
    if (!Array.isArray(usage[key]) || usage[key].length >= 1000) throw new Error('Incomplete analytics: '+key);
  const totals = {r2_bytes:0,r2_a:0,r2_b:0,worker_requests:0,d1_reads:0,d1_writes:0,d1_bytes:0};
  for (const row of usage.r2OperationsAdaptiveGroups) {
    const action=row.dimensions.actionType, count=integer(row.sum.requests);
    // Dashboard reads without an explicit R2 pricing class. Reserve margin in both budgets.
    if(action==='GetBucketNotificationConfiguration'||action==='GetBucketSippyConfiguration'){
      totals.r2_a+=count;
      totals.r2_b+=count;
    }
    else if(classA.has(action))totals.r2_a+=count;
    else if(classB.has(action))totals.r2_b+=count;
    else if(!free.has(action))throw new Error('Unclassified R2 operation: '+action);
  }
  for (const row of usage.r2StorageAdaptiveGroups) {
    const size=integer(row.max.payloadSize)+integer(row.max.metadataSize);
    if(row.dimensions.storageClass!=='Standard' && (size>0||integer(row.max.objectCount)>0))throw new Error('Non-free R2 storage class');
    totals.r2_bytes+=size;
  }
  for(const row of usage.workersInvocationsAdaptive)totals.worker_requests+=integer(row.sum.requests);
  for(const row of usage.d1AnalyticsAdaptiveGroups){totals.d1_reads+=integer(row.sum.rowsRead);totals.d1_writes+=integer(row.sum.rowsWritten);}
  return totals;
}
