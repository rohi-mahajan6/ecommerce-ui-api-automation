import { io, type Socket } from 'socket.io-client';
import { env } from '../config/env';

export interface ChatSocket {
  socket: Socket;
  received: any[];
  waitFor: (pred: (msg: any) => boolean, timeoutMs?: number) => Promise<any>;
  close: () => void;
}

// Connects to the API's Socket.IO server. cookie is optional: the server
// doesn't authenticate sockets at all, which is one of the things tested.
export async function connectChatSocket(opts: { cookie?: string; event?: string } = {}): Promise<ChatSocket> {
  const socket = io(env.apiUrl, {
    transports: ['websocket'],
    extraHeaders: opts.cookie ? { cookie: opts.cookie } : undefined,
    reconnection: false,
  });
  const received: any[] = [];
  const event = opts.event ?? 'newMessage';
  socket.on(event, (m) => received.push(m));

  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });

  const waitFor = (pred: (msg: any) => boolean, timeoutMs = 5000) =>
    new Promise<any>((resolve, reject) => {
      const hit = received.find(pred);
      if (hit) return resolve(hit);
      const timer = setTimeout(() => {
        socket.off(event, onMsg);
        reject(new Error(`no matching "${event}" within ${timeoutMs}ms, got ${JSON.stringify(received).slice(0, 300)}`));
      }, timeoutMs);
      const onMsg = (m: any) => {
        if (pred(m)) {
          clearTimeout(timer);
          socket.off(event, onMsg);
          resolve(m);
        }
      };
      socket.on(event, onMsg);
    });

  return { socket, received, waitFor, close: () => socket.close() };
}

// socket.emit has no ack for joinChat, so give the server a beat to process
// the join before anything is sent to the room.
export async function join(s: ChatSocket, chatId: string) {
  s.socket.emit('joinChat', chatId);
  await new Promise((r) => setTimeout(r, 300));
}
