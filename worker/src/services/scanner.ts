// Malware scanning hook. OFF by default (FEATURE_MALWARE_SCANNER flag).
// Integration point: wire to ClamAV endpoint or scanning service when enabled.

export interface ScanResult {
  clean: boolean;
  reason?: string;
}

export async function scanFile(_env: { FEATURE_MALWARE_SCANNER?: string }, _data: ArrayBuffer): Promise<ScanResult> {
  if (_env.FEATURE_MALWARE_SCANNER !== 'true') {
    return { clean: true };
  }
  // TODO: POST to ClamAV/scan service. Failsafe: fail closed if scanner is configured but unreachable.
  return { clean: true };
}
