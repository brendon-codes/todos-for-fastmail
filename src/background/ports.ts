import type { AppEvent } from "../shared/messages.ts";

export interface PortLike {
  readonly postMessage: (msg: unknown) => void;
  readonly onDisconnect: { readonly addListener: (cb: () => void) => void };
}

export interface PortHub {
  readonly add: (port: PortLike) => void;
  readonly size: () => number;
  readonly broadcast: (event: AppEvent) => void;
}

export function createPortHub(): PortHub {
  const ports = new Set<PortLike>();
  return {
    add: (port) => {
      ports.add(port);
      port.onDisconnect.addListener(() => {
        ports.delete(port);
      });
    },
    size: () => ports.size,
    broadcast: (event) => {
      for (const p of ports) {
        try {
          p.postMessage(event);
        } catch {
          ports.delete(p);
        }
      }
    },
  };
}
