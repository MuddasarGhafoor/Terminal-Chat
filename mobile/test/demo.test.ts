// The demo: a chat with a made-up friend.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createDemo} from '@shared/demo';
import {encodeReply, parseMessageContent} from '@shared/messageText';
import {FILE_STATE, STATUS, type Message} from '@shared/types';
import {isNewer, lookForUpdate} from '@shared/updates';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function open() {
  const files = new Map<string, Uint8Array>();
  const seen = {messages: [] as Message[], updated: [] as Message[], ticks: [] as number[], typing: 0};
  const demo = createDemo({
    uuid: () => crypto.randomUUID(),
    touch: true,
    fromBase64: text => new Uint8Array(Buffer.from(text, 'base64')),
    keep: (id, _name, content) => files.set(id, content),
    drop: id => files.delete(id),
    error: text => new Error(text),
    emit: {
      message: m => seen.messages.push(m),
      updated: m => seen.updated.push(m),
      status: ({status}) => seen.ticks.push(status),
      typing: () => seen.typing++,
    },
  });
  return {demo, files, seen};
}

test('the demo begins with a chat that shows what the app can do', async () => {
  const {demo, files} = open();
  const {messages, hasMore} = await demo.listMessages(100);
  assert.equal(hasMore, false);
  assert.match(messages[0].content, /made-up friend/);
  const times = messages.map(m => m.timestamp);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  const kinds = (await demo.listFiles()).map(m => parseMessageContent(m.content));
  assert.deepEqual(kinds.map(k => k.body), ['Packing list.txt', 'Voice message.wav', 'Evening in the hills.webp']);
  assert.equal(files.size, 3);
  assert.equal(String.fromCharCode(...[...files.values()][0].slice(8, 12)), 'WEBP');
  assert.equal((await demo.listPinned()).length, 1);
  assert.equal((await demo.listStarred()).length, 1);
  const page = await demo.listMessages(5, messages[8]);
  assert.deepEqual(page.messages.map(m => m.id), messages.slice(3, 8).map(m => m.id));
  assert.equal(page.hasMore, true);
  demo.end();
  assert.equal(files.size, 0);
});

test('the friend reads, types and answers once', async () => {
  const {demo, seen} = open();
  const first = await demo.sendMessage('one');
  assert.equal(first.status, STATUS.PENDING);
  const second = await demo.sendMessage(encodeReply(first.id, 'is it encrypted?'));
  const file = await demo.sendFile('f1', 'cat.png', {size: 3}, null);
  const last = await demo.sendMessage('is it encrypted?');
  assert.equal(file.fileState, FILE_STATE.GO);
  await wait(6000);
  assert.deepEqual(seen.ticks.sort(), [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
  assert.equal(seen.typing, 1);
  assert.equal(seen.messages.length, 1);
  const answer = parseMessageContent(seen.messages[0].content);
  assert.equal(answer.replyToId, last.id);
  assert.match(answer.body, /encrypted/);
  const [now] = await demo.getMessages(['f1']);
  assert.equal(now.fileState, FILE_STATE.ARRIVED);
  assert.equal(now.status, STATUS.READ);
  assert.equal((await demo.searchMessages('ENCRYPTED')).at(-1)?.id, seen.messages[0].id);
  assert.equal((await demo.getMessages([second.id])).length, 1);
  demo.end();
});

test('messages of the demo change like real ones', async () => {
  const {demo, files, seen} = open();
  const {messages} = await demo.listMessages(100);
  const theirs = messages[0];
  await assert.rejects(demo.editMessage(theirs.id, 'x'), /own/);
  await assert.rejects(demo.deleteMessage(theirs.id, true), /own/);
  assert.equal(await demo.deleteMessage(theirs.id, false), null);
  const mine = await demo.sendMessage('helo');
  assert.equal((await demo.editMessage(mine.id, 'hello')).edited, true);
  assert.equal((await demo.setReaction(mine.id, '👍')).myReaction, '👍');
  assert.equal((await demo.setReaction(mine.id, '')).myReaction, null);
  assert.equal((await demo.deleteMessage(mine.id, true))?.deleted, true);
  const ids = (await demo.listFiles()).map(m => m.id);
  assert.equal(await demo.removeFiles(ids), 3);
  assert.equal(files.size, 0);
  assert.equal(seen.updated.length, 3);
  // Nothing is said after it was closed.
  demo.end();
  await wait(4500);
  assert.equal(seen.messages.length, 0);
});

test('a newer version is told from an older one', async t => {
  assert.equal(isNewer('v1.10.0', '1.9.3'), true);
  assert.equal(isNewer('1.0.0', '1.0.0'), false);
  assert.equal(isNewer('0.9', '1.0.0'), false);
  const github = t.mock.method(globalThis, 'fetch', async () => Response.json({tag_name: 'v1.2.0'}));
  assert.deepEqual(await lookForUpdate('1.0.0'), {text: 'Version 1.2.0 is available. You have 1.0.0.', newer: true});
  assert.equal((await lookForUpdate('1.2.0')).newer, false);
  assert.match((await lookForUpdate('1.0.0', true)).text, /ask whoever made it/);
  github.mock.mockImplementation(async () => new Response('', {status: 404}));
  assert.match((await lookForUpdate('1.0.0')).text, /no release/);
  github.mock.mockImplementation(async () => Promise.reject(new TypeError('offline')));
  assert.match((await lookForUpdate('1.0.0')).text, /not be reached/);
});
