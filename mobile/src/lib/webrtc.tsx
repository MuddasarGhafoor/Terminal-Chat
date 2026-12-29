// Direct connections to the other app (WebRTC).
//
// React Native has none of its own, but every phone has a browser that does. So a page
// that nobody sees makes the connections (webrtcPage.ts), and what is here looks to
// shared/transfers.ts like the RTCPeerConnection of a browser. Files stay sealed on this
// way: the page only passes the blocks on.

import {useState} from 'react';
import {StyleSheet, View} from 'react-native';
import * as Network from 'expo-network';
import {WebView, type WebViewMessageEvent} from 'react-native-webview';

import {base64ToBytes, bytesToBase64} from './encoding';
import {uuidv4} from './rand';
import {PAGE} from './webrtcPage';

type Listener = (event: never) => void;

/** `onopen = ...` and `addEventListener('open', ...)`, the way browsers do it. */
class Emitter {
  private listeners = new Map<string, Listener[]>();

  addEventListener(name: string, listener: Listener) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }

  protected fire(name: string, event: object = {}) {
    const own = (this as unknown as Record<string, Listener | undefined>)[`on${name}`];
    for (const listener of [own, ...(this.listeners.get(name) ?? [])]) listener?.(event as never);
  }
}

interface Description {
  type: 'offer' | 'answer';
  sdp: string;
}

/** What the page tells. */
type News =
  | {ev: 'ready'}
  | {ev: 'gathering'; pc: string; state: string; local: Description | null}
  | {ev: 'state'; pc: string; state: string}
  | {ev: 'channel'; pc: string; ch: string; state: string}
  | {ev: 'open' | 'closed'; ch: string}
  | {ev: 'message'; ch: string; text?: string; data?: string}
  | {ev: 'sent'; ch: string; n: number; buffered: number}
  | {ev: 'reply'; id: string; pc?: string; value?: Description; local?: Description | null; error?: string}
  | {ev: 'problem'; op: string; text: string};

// --- the way to the page ----------------------------------------------------------------

/** The part of a WebView that is needed here. */
interface Page {
  injectJavaScript: (script: string) => void;
}

/** Runs a script in the page; null while there is none. */
let inject: ((script: string) => void) | null = null;
let ready = false;
let commands: object[] = [];

/** Everything of one moment goes over together. */
function tell(command: object): void {
  commands.push(command);
  if (commands.length === 1) queueMicrotask(flush);
}

function flush(): void {
  if (!ready || !inject || !commands.length) return;
  // The two are allowed in JSON, but not in every script.
  const list = JSON.stringify(commands).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  commands = [];
  inject(`rtc(${list});true;`);
}

const peers = new Map<string, Peer>();
const channels = new Map<string, Channel>();
const calls = new Map<string, {pc: string; resolve: (value?: Description) => void; reject: (err: Error) => void}>();

/** The page is gone, and all connections with it. */
function reset(): void {
  ready = false;
  commands = [];
  for (const peer of [...peers.values()]) peer.gone();
}

function hear(news: News): void {
  switch (news.ev) {
    case 'ready':
      ready = true;
      flush();
      break;
    case 'gathering':
      peers.get(news.pc)?.gathered(news.state, news.local);
      break;
    case 'state':
      peers.get(news.pc)?.changed(news.state);
      break;
    case 'channel':
      peers.get(news.pc)?.opened(news.ch, news.state);
      break;
    case 'open':
    case 'closed':
      channels.get(news.ch)?.changed(news.ev);
      break;
    case 'message':
      channels.get(news.ch)?.arrived(news.data === undefined ? news.text! : base64ToBytes(news.data).slice().buffer);
      break;
    case 'sent':
      channels.get(news.ch)?.sent(news.n, news.buffered);
      break;
    case 'reply': {
      const call = calls.get(news.id);
      calls.delete(news.id);
      if (news.pc && news.local) peers.get(news.pc)?.gathered(null, news.local);
      if (news.error === undefined) call?.resolve(news.value);
      else call?.reject(new Error(news.error));
      break;
    }
  }
}

// --- the connections ---------------------------------------------------------------------

/** The address of this phone in its own network. */
let address: string | null = null;

/** Browsers hide that address behind a made-up name, which other devices often cannot
 *  look up. The description only goes to the other app, sealed. */
const withAddress = ({type, sdp}: Description): Description => ({
  type,
  sdp: address ? sdp.replace(/[\w-]+\.local\b/g, address) : sdp,
});

class Channel extends Emitter {
  binaryType = 'arraybuffer';
  readyState: string;
  /** On the way to the page, and waiting there. */
  private passing = 0;
  private waiting = 0;
  private threshold = 0;

  constructor(
    readonly id: string,
    state: string,
  ) {
    super();
    this.readyState = state;
    channels.set(id, this);
  }

  get bufferedAmount() {
    return this.passing + this.waiting;
  }

  get bufferedAmountLowThreshold() {
    return this.threshold;
  }

  set bufferedAmountLowThreshold(n: number) {
    this.threshold = n;
    tell({op: 'low', ch: this.id, n});
  }

  send(what: string | Uint8Array) {
    this.passing += what.length;
    tell({op: 'send', ch: this.id, ...(typeof what === 'string' ? {text: what} : {data: bytesToBase64(what)})});
  }

  sent(n: number, buffered: number) {
    const before = this.bufferedAmount;
    this.passing -= n;
    this.waiting = buffered;
    if (before > this.threshold && this.bufferedAmount <= this.threshold) this.fire('bufferedamountlow');
  }

  arrived(data: string | ArrayBuffer) {
    this.fire('message', {data});
  }

  changed(what: 'open' | 'closed') {
    if (this.readyState === 'closed') return;
    this.readyState = what;
    if (what === 'closed') channels.delete(this.id);
    this.fire(what === 'open' ? 'open' : 'close');
  }
}

class Peer extends Emitter {
  private id = uuidv4();
  private own: Channel[] = [];
  localDescription: Description | null = null;
  iceGatheringState = 'new';
  connectionState = 'new';

  constructor(config: RTCConfiguration) {
    super();
    peers.set(this.id, this);
    tell({op: 'open', pc: this.id, config});
  }

  private call(name: string, arg?: object): Promise<Description | undefined> {
    if (!peers.has(this.id)) return Promise.reject(new Error('closed'));
    return new Promise((resolve, reject) => {
      const id = uuidv4();
      calls.set(id, {pc: this.id, resolve, reject});
      tell({op: 'call', pc: this.id, name, arg, id});
    });
  }

  createOffer = () => this.call('createOffer');
  createAnswer = () => this.call('createAnswer');
  setLocalDescription = (description: Description) => this.call('setLocalDescription', description);
  setRemoteDescription = (description: Description) => this.call('setRemoteDescription', description);

  createDataChannel(label: string): Channel {
    const channel = new Channel(uuidv4(), 'connecting');
    this.own.push(channel);
    tell({op: 'channel', pc: this.id, ch: channel.id, label});
    return channel;
  }

  gathered(state: string | null, local: Description | null) {
    if (local) this.localDescription = withAddress(local);
    if (!state || state === this.iceGatheringState) return;
    this.iceGatheringState = state;
    this.fire('icegatheringstatechange');
  }

  changed(state: string) {
    this.connectionState = state;
    this.fire('connectionstatechange');
  }

  opened(ch: string, state: string) {
    const channel = new Channel(ch, state);
    this.own.push(channel);
    this.fire('datachannel', {channel});
  }

  /** Closing says nothing to whoever closes it, as in a browser. */
  close() {
    if (!peers.delete(this.id)) return;
    tell({op: 'close', pc: this.id});
    this.connectionState = 'closed';
    for (const [id, call] of calls) {
      if (call.pc !== this.id) continue;
      calls.delete(id);
      call.reject(new Error('closed'));
    }
    // The page has nothing to tell about them any more.
    for (const channel of this.own) setTimeout(() => channel.changed('closed'), 0);
  }

  gone() {
    this.close();
    this.changed('closed');
  }
}

/** A new connection. Without a window of the app there is no page to make it. */
export function connection(config: RTCConfiguration): RTCPeerConnection {
  if (!inject) throw new Error('no window');
  Network.getIpAddressAsync().then(
    ip => (address = /^\d+\.\d+\.\d+\.\d+$/.test(ip) && ip !== '0.0.0.0' ? ip : null),
    () => (address = null),
  );
  return new Peer(config) as unknown as RTCPeerConnection;
}

/** The page came or went. This is not written inside the component, or React would take the
 *  page away and give it back every time something on the screen changes. */
function attach(page: Page | null): void {
  if (page) {
    inject = script => page.injectJavaScript(script);
  } else {
    inject = null;
    reset();
  }
}

/** The page. It has to be on the screen somewhere, or Android would stop it. */
export function Connections() {
  // Android can end a page to get memory back. Then a new one takes its place.
  const [round, setRound] = useState(0);
  return (
    <View style={styles.box} pointerEvents="none" aria-hidden importantForAccessibility="no-hide-descendants">
      <WebView
        key={round}
        ref={attach}
        source={{html: PAGE, baseUrl: 'https://localhost'}}
        originWhitelist={['https://localhost', 'about:blank']}
        onMessage={(e: WebViewMessageEvent) => hear(JSON.parse(e.nativeEvent.data) as News)}
        onRenderProcessGone={() => setRound(n => n + 1)}
        onContentProcessDidTerminate={() => setRound(n => n + 1)}
        incognito
        cacheEnabled={false}
        domStorageEnabled={false}
        allowFileAccess={false}
        geolocationEnabled={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden'},
});
