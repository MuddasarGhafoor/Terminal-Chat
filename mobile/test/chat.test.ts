// The chat on one phone, without a connection.
import assert from 'node:assert/strict';
import * as nodeCrypto from 'node:crypto';
import {existsSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {encodeReply, parseMessageContent} from '@shared/messageText';
import {FILE_STATE, STATUS} from '@shared/types';

import {api, on} from '../src/core/api';
import {encodeFile} from '../src/core/control';
import {sealBackup} from '../src/core/backup';
import {gcmSeal, blockNonce} from '../src/core/crypto';
import {currentSession} from '../src/core/state';
import {bytesToBase64} from '../src/lib/encoding';
import {uuidv4} from '../src/lib/rand';
import {newPhone, PASSWORD, setupFile} from './phone';
import {Directory} from './shims/file-system';
import {asked} from './shims/native';
import {finger} from './shims/secure-store';

const BAD = 'not the password';
const randomBytes = (length: number) => new Uint8Array(nodeCrypto.randomBytes(length));
let phone: string;

before(async () => {
  phone = newPhone();
  await api.start();
  assert.equal(api.bootstrap().needsSetup, true);
  await assert.rejects(api.importSetup('{}'), /not a setup file/);
  await api.importSetup(await setupFile());
  assert.equal(api.bootstrap().username, 'alpha');
  await assert.rejects(api.login(BAD), /authentication failed/i);
  const session = await api.login(PASSWORD);
  assert.equal(session.peerUsername, 'beta');
  api.chatOpened();
});

/** The other person sends something. */
function receive(content: string, id = uuidv4()) {
  currentSession().store.insertMessage({
    id,
    sender: 'beta',
    recipient: 'alpha',
    content,
    createdAt: Date.now(),
    status: STATUS.DELIVERED,
    readAcked: false,
    needsSend: false,
  });
  return id;
}

test('messages are kept, changed and found', async () => {
  const sent = await api.sendMessage('Hello *there* 👍  \n');
  assert.equal(sent.content, 'Hello *there* 👍');
  assert.equal(sent.status, STATUS.PENDING);
  await assert.rejects(api.sendMessage('   '), /empty/);
  await assert.rejects(api.sendMessage('x'.repeat(8001)), /longer than 8000/);
  assert.equal((await api.editMessage(sent.id, 'Hello again')).edited, true);
  assert.equal((await api.setReaction(sent.id, '❤️')).myReaction, '❤️');
  assert.equal((await api.setReaction(sent.id, '')).myReaction, null);
  assert.equal((await api.setPinned(sent.id, true)).pinned, true);
  assert.equal((await api.setStarred(sent.id, true)).starred, true);
  assert.deepEqual((await api.listPinned()).map(m => m.id), [sent.id]);
  assert.deepEqual((await api.listStarred()).map(m => m.id), [sent.id]);

  const theirs = receive('An answer');
  await assert.rejects(api.editMessage(theirs, 'Not mine'), /Only your own/);
  await assert.rejects(api.deleteMessage(theirs, true), /Only your own/);
  assert.equal(parseMessageContent((await api.sendMessage(encodeReply(theirs, 'Yes'))).content).replyToId, theirs);
  assert.deepEqual((await api.searchMessages('AGAIN')).map(m => m.id), [sent.id]);
  assert.equal(await api.deleteMessage(theirs, false), null);
  assert.equal((await api.deleteMessage(sent.id, true))?.deleted, true);
  assert.equal((await api.searchMessages('again')).length, 0);
});

test('nothing readable is in the database', () => {
  const folder = join(phone, 'databases');
  const everything = Buffer.concat(readdirSync(folder).map(name => readFileSync(join(folder, name))));
  assert(!everything.includes('Hello') && !everything.includes('An answer') && everything.includes('beta'));
});

test('pages', async () => {
  await api.deleteChat(PASSWORD);
  for (let i = 0; i < 25; i++) receive(`number ${i}`);
  const last = await api.listMessages(10);
  assert.deepEqual([last.messages.length, last.hasMore], [10, true]);
  const first = await api.listMessages(20, last.messages[0]);
  assert.deepEqual([first.messages.length, first.hasMore], [15, false]);
  assert.equal(new Set([...first.messages, ...last.messages].map(m => m.content)).size, 25);
});

test('own files are sealed, shown and saved', async () => {
  const source = join(phone, 'picture.png');
  const contents = randomBytes(3_000_001);
  writeFileSync(source, contents);
  const parts: number[] = [];
  const file = {uri: source, name: 'my: picture.png', width: 30, height: 20};
  const message = (await api.sendFile(file, null, () => false, part => parts.push(part)))!;
  const {size, width, height} = parseMessageContent(message.content).file!;
  assert.deepEqual([size, width, height], [contents.length, 30, 20]);
  assert.equal(parseMessageContent(message.content).body, 'my_ picture.png');
  assert.deepEqual([message.fileHere, parts.at(-1)], [true, 1]);
  assert(!readFileSync(join(phone, 'documents/files/alpha', message.id)).includes(contents.subarray(0, 64)));

  const copy = fileURLToPath(await api.fileUri(message.id));
  assert.deepEqual(new Uint8Array(readFileSync(copy)), contents);
  await api.openFile(message.id);
  assert.equal(asked.at(-1), 'open file');
  api.chatLocked();
  assert(!existsSync(copy));

  Directory.chosen = null;
  assert.equal(await api.saveFile(message.id), null);
  Directory.chosen = join(phone, 'Download');
  assert.equal(await api.saveFile(message.id), 'Download/my_ picture.png');
  assert.deepEqual(new Uint8Array(readFileSync(join(phone, 'Download/my_ picture.png'))), contents);
  assert.equal(await api.removeFiles([message.id]), 0, 'the other person still waits for it');
  assert.equal(await api.sendFile(file, null, () => true, () => {}), null);
  await api.deleteMessage(message.id, true);
  assert.deepEqual(readdirSync(join(phone, 'documents/files/alpha')), []);
});

test('files of the other person arrive piece by piece', async () => {
  const [key, contents, id] = [randomBytes(32), randomBytes(200_000), uuidv4()];
  receive(encodeFile(null, {key: bytesToBase64(key), size: contents.length}, 'notes.txt'), id);
  const plain = 64 * 1024 - 16;
  const blocks = Array.from({length: 4}, (_, i) =>
    gcmSeal(key, blockNonce(i), contents.slice(i * plain, (i + 1) * plain)),
  );
  assert.deepEqual(await api.wantedFiles(), [{id, total: contents.length + 4 * 16}]);
  assert.equal(await api.arrivedBytes(id), 0);
  await assert.rejects(api.writeFile(id, 0, blocks[1]), /unexpected/);
  await api.writeFile(id, 0, blocks[0]);
  await assert.rejects(api.finishFile(id), /not complete/);
  // The app was closed in the middle of a block.
  const part = join(phone, 'documents/files/alpha', `${id}.part`);
  writeFileSync(part, Buffer.concat([readFileSync(part), blocks[1].slice(0, 1000)]));
  assert.equal(await api.arrivedBytes(id), 64 * 1024);
  await api.writeFile(id, 64 * 1024, Buffer.concat(blocks.slice(1)));
  const seen: string[] = [];
  const stop = on.updated(message => seen.push(message.id));
  await api.finishFile(id);
  stop();
  assert.deepEqual(seen, [id]);
  assert.deepEqual(new Uint8Array(readFileSync(fileURLToPath(await api.fileUri(id)))), contents);
  assert.equal((await api.listFiles())[0].id, id);
  assert.equal(await api.removeFiles([id]), 1);
  assert.equal((await api.listFiles())[0].fileState, FILE_STATE.HOLD);
  await api.setFileStep(id, 'go');
  assert.equal((await api.wantedFiles()).length, 1, 'it can be fetched again');
});

test('a backup can be read back, also with the key of the database', async () => {
  const id = (await api.sendMessage('Keep this')).id;
  await api.setReaction(id, '👍');
  Directory.chosen = join(phone, 'Backups');
  const saved = await api.exportBackup(PASSWORD);
  const text = readFileSync(join(phone, saved!), 'utf8');
  assert(!text.includes('Keep') && !text.includes('alpha'));
  await api.setAutoBackup(true);
  const [automatic] = readdirSync(Directory.chosen).filter(name => name.startsWith('backup-alpha-'));
  assert.match(automatic, /^backup-alpha-\d{4}-\d\d-\d\d\.json$/);
  const night = readFileSync(join(Directory.chosen, automatic), 'utf8');

  await assert.rejects(api.importBackup(text, BAD), /Wrong password/);
  await assert.rejects(api.importBackup('{}', PASSWORD), /not a chat backup/);
  assert.equal(await api.importBackup(text, PASSWORD), 0);
  await api.deleteChat(PASSWORD);
  assert(!existsSync(join(Directory.chosen, automatic)));
  assert.equal((await api.listMessages(5)).messages.length, 0);
  assert((await api.importBackup(night, PASSWORD)) > 0);
  assert.equal((await api.getMessages([id]))[0].myReaction, '👍');
  const other = [{...currentSession().store.exportMessages()[0], sender: 'gamma'}];
  await assert.rejects(api.importBackup(await sealBackup(PASSWORD, other), PASSWORD), /different chat/);
  await api.setAutoBackup(false);
});

test('an export is readable, and leaves nothing behind when it fails', async () => {
  const source = join(phone, 'a.txt');
  writeFileSync(source, 'text of a file');
  const {id} = (await api.sendFile({uri: source, name: 'a.txt'}, null, () => false, () => {}))!;
  Directory.chosen = join(phone, 'Exports');
  const folder = await api.exportChat(PASSWORD, 'The chat', [{id, name: 'a.txt'}]);
  assert.equal(readFileSync(join(phone, folder!, 'chat.txt'), 'utf8'), 'The chat');
  assert.equal(readFileSync(join(phone, folder!, 'files/a.txt'), 'utf8'), 'text of a file');
  await assert.rejects(api.exportChat(BAD, 'The chat', []), /authentication failed/i);
  assert.equal(readdirSync(Directory.chosen).length, 1);
});

test('PIN, fingerprint and a new password', async () => {
  await assert.rejects(api.setPin(PASSWORD, '12'), /4 to 8 digits/);
  await assert.rejects(api.setPin(BAD, '4711'), /authentication failed/i);
  await api.setPin(PASSWORD, '4711');
  assert.equal((await api.loginState()).pin, true);
  await api.login('4711');
  await assert.rejects(api.login('0000'), /4 more times/);
  await api.login('4711');

  await api.setFingerprint(PASSWORD, true);
  assert.equal((await api.loginState()).fingerprint, true);
  finger.works = false;
  assert.equal(await api.loginWithFingerprint(), null);
  finger.works = true;
  assert.equal((await api.loginWithFingerprint())?.username, 'alpha');

  await assert.rejects(api.changePassword(PASSWORD, 'short'), /at least 10/);
  await api.changePassword(PASSWORD, 'the second password');
  await assert.rejects(api.login(PASSWORD), /authentication failed/i);
  await api.login('4711');
  await api.login('the second password');
  assert((await api.listMessages(5)).messages.some(m => m.content.includes('a.txt')));

  for (const left of [/4 more/, /3 more/, /2 more/, /once more/, /password now/]) {
    await assert.rejects(api.login('0000'), left);
  }
  assert.equal((await api.loginState()).pin, false);
  await assert.rejects(api.login('4711'), /authentication failed/i);
  await api.login('the second password');
  assert.equal((await api.loginState()).pin, true);
  await api.setPin('the second password', null);
  await api.setFingerprint('the second password', false);
  const {pin, fingerprint} = await api.loginState();
  assert.deepEqual([pin, fingerprint], [false, false]);
  assert.equal(currentSession().store.getSetting('unlock_keys'), null);
});
