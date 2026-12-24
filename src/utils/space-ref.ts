import type { MCPClient } from '../client/mcp-client';
import type { MCPSpace } from '../client/types';
import { tr } from './i18n';
import { terminalText } from './terminal-text';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The same ID, in capitals or not: the server writes it without. */
export const canonicalId = (id: string): string => (UUID.test(id) ? id.toLowerCase() : id);

/** Find a space by ID, then by exact name, then by name whatever its case. */
export function findSpace(spaces: MCPSpace[], reference: string): MCPSpace {
  const wanted = reference.trim();
  const lower = wanted.toLowerCase();
  const byId = spaces.find((space) => space.id.toLowerCase() === lower);
  if (byId) return byId;
  const exact = spaces.filter((space) => space.name === wanted);
  const matches = exact.length ? exact : spaces.filter((s) => s.name.toLowerCase() === lower);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new Error(
      tr(
        'Several spaces are named "{0}". Use an ID: {1}',
        terminalText(wanted),
        matches.map((space) => space.id).join(', ')
      )
    );
  }
  throw new Error(
    tr('Space not found: {0}. Run deposium space list to see yours.', terminalText(wanted))
  );
}

/** Turn what the user typed after --space into an ID. An ID costs no request. */
export async function spaceIdOf(
  client: Pick<MCPClient, 'listSpaces'>,
  reference: string
): Promise<string> {
  const wanted = reference.trim();
  return UUID.test(wanted) ? canonicalId(wanted) : findSpace(await client.listSpaces(), wanted).id;
}
