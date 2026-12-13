export interface SocketHandle {
  close(): void;
}

export interface SocketOptions<T> {
  url: string;
  onMessage(message: T): void;
  onOpenChange?(open: boolean): void;
}

export function openSocket<T>({ url, onMessage, onOpenChange }: SocketOptions<T>): SocketHandle {
  let socket: WebSocket | null = null;
  let closed = false;
  let retryMs = 500;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const connect = () => {
    if (closed) return;
    socket = new WebSocket(url);
    socket.onopen = () => {
      retryMs = 500;
      onOpenChange?.(true);
    };
    socket.onmessage = (event) => {
      try {
        onMessage(JSON.parse(String(event.data)) as T);
      } catch {
        return;
      }
    };
    socket.onclose = () => {
      onOpenChange?.(false);
      if (closed) return;
      retryTimer = setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, 8000);
    };
    socket.onerror = () => socket?.close();
  };

  connect();

  return {
    close() {
      closed = true;
      clearTimeout(retryTimer);
      socket?.close();
    },
  };
}
