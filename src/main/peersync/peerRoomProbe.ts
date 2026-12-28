/**
 * Whether a hub scope id is a PeerSync room (an external audience that must
 * never use local workspace auto-approval rules). The PeerSync IPC module
 * registers the probe so the workspace hub does not import PeerSync's graph.
 */
let probe: (roomId: string) => boolean = () => false

export function setPeerRoomProbe(next: (roomId: string) => boolean): void {
  probe = next
}

export function isKnownPeerRoom(roomId: string): boolean {
  try {
    return probe(roomId)
  } catch {
    return false
  }
}
