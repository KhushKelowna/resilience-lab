/** The five protections, each of which can be switched off (REQ-PROT). */
export interface Protections {
  timeLimits: boolean;
  safeRetries: boolean;
  circuitBreakers: boolean;
  fallbacks: boolean;
  lineLimit: boolean;
}
export type ProtectionName = keyof Protections;

export const allProtections: Protections = {
  timeLimits: true,
  safeRetries: true,
  circuitBreakers: true,
  fallbacks: true,
  lineLimit: true,
};

export const noProtections: Protections = {
  timeLimits: false,
  safeRetries: false,
  circuitBreakers: false,
  fallbacks: false,
  lineLimit: false,
};
