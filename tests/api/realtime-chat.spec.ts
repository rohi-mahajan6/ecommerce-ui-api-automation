import { test, expect } from '../../src/fixtures/test';
import { connectChatSocket, join, type ChatSocket } from '../../src/utils/socket';

// Support chat: messages are saved over REST and pushed to everyone in the
// Socket.IO room chat:<id>. These tests use a real socket.io client.

const open: ChatSocket[] = [];
test.afterEach(() => {
  while (open.length) open.pop()!.close();
});

async function socketFor(cookie?: string, event?: string) {
  const s = await connectChatSocket({ cookie, event });
  open.push(s);
  return s;
}

const cookieHeader = async (api: { session: { cookies: () => Promise<{ name: string; value: string }[]> } }) =>
  (await api.session.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');

test('customer message reaches the admin in real time, with the right sender', async ({ shopper, admin }) => {
  const chat = (await (await shopper.chat.create()).json()).chat;
  const adminSocket = await socketFor(await cookieHeader(admin));
  await join(adminSocket, chat.id);

  const text = `where is my order? ${Date.now()}`;
  expect((await shopper.chat.send(chat.id, text)).status()).toBe(200);

  const msg = await adminSocket.waitFor((m) => m.content === text);
  expect(msg.chatId).toBe(chat.id);
  expect(msg.senderId).toBe(shopper.session.userId);
  expect(msg.type).toBe('TEXT');
});

test('admin reply reaches the customer, and both messages are persisted in order', async ({ shopper, admin }) => {
  const chat = (await (await shopper.chat.create()).json()).chat;
  const customerSocket = await socketFor(await cookieHeader(shopper));
  await join(customerSocket, chat.id);

  await shopper.chat.send(chat.id, 'hello?');
  const reply = `Hi, this is support ${Date.now()}`;
  await admin.chat.send(chat.id, reply);

  const got = await customerSocket.waitFor((m) => m.content === reply);
  expect(got.senderId).toBe(admin.session.userId);

  const stored = (await (await shopper.chat.get(chat.id)).json()).chat.messages as { content: string }[];
  expect(stored.map((m) => m.content)).toEqual(['hello?', reply]);
});

test('messages for one chat do not leak into another chat\'s room', async ({ newShopper, admin }) => {
  const a = await newShopper();
  const b = await newShopper();
  const chatA = (await (await a.chat.create()).json()).chat;
  const chatB = (await (await b.chat.create()).json()).chat;

  const listenerOnB = await socketFor(await cookieHeader(b));
  await join(listenerOnB, chatB.id);

  await admin.chat.send(chatA.id, 'for A only');
  await new Promise((r) => setTimeout(r, 1000));
  expect(listenerOnB.received.map((m) => m.content)).not.toContain('for A only');
  void chatA;
});

test('resolving a chat notifies the admin room', async ({ shopper, admin }) => {
  const chat = (await (await shopper.chat.create()).json()).chat;
  const adminRoom = await socketFor(await cookieHeader(admin), 'chatStatusUpdated');
  adminRoom.socket.emit('joinAdmin');
  await new Promise((r) => setTimeout(r, 300));

  await admin.chat.setStatus(chat.id, 'RESOLVED');
  const evt = await adminRoom.waitFor((c) => c.id === chat.id);
  expect(evt.status).toBe('RESOLVED');
});

test('a socket with no login should not be able to listen to a customer\'s chat @known-defect', async ({ shopper }) => {
  test.info().annotations.push({
    type: 'issue',
    description: 'Socket.IO has no auth middleware and joinChat accepts any room name. Anyone who knows or guesses a chat id can listen to the conversation live.',
  });
  test.fail();
  const chat = (await (await shopper.chat.create()).json()).chat;
  const stranger = await socketFor(); // no cookie at all
  await join(stranger, chat.id);

  await shopper.chat.send(chat.id, 'my address is 1 Private Lane');
  await new Promise((r) => setTimeout(r, 1000));
  expect(stranger.received).toHaveLength(0);
});

test('a socket with no login should not be able to join the admin room @known-defect', async ({ shopper, admin }) => {
  test.info().annotations.push({
    type: 'issue',
    description: 'joinAdmin has no check either, so anyone can watch every chat status change.',
  });
  test.fail();
  const chat = (await (await shopper.chat.create()).json()).chat;
  const stranger = await socketFor(undefined, 'chatStatusUpdated');
  stranger.socket.emit('joinAdmin');
  await new Promise((r) => setTimeout(r, 300));

  await admin.chat.setStatus(chat.id, 'RESOLVED');
  await new Promise((r) => setTimeout(r, 1000));
  expect(stranger.received).toHaveLength(0);
});
