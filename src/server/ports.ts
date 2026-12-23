export const serverNames = ["shop", "seats", "payments", "suggestions"] as const;
export type ServerName = (typeof serverNames)[number];

/** The four servers of one experiment use four ports in a row. */
export const portOf = (server: ServerName, firstPort: number): number => firstPort + serverNames.indexOf(server);
