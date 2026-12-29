// The page behind webrtc.tsx: it has the real connections and does what it is told.
// Every message is JSON; `rtc()` gets a list of them. Bytes travel as base64.

const SCRIPT = String.raw`
const peers = new Map(), channels = new Map();
const post = message => window.ReactNativeWebView.postMessage(JSON.stringify(message));

const encode = buffer => {
  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return btoa(text);
};
const decode = data => {
  const text = atob(data), bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
};

const hook = (ch, channel) => {
  channels.set(ch, channel);
  channel.binaryType = 'arraybuffer';
  channel.onopen = () => post({ev: 'open', ch});
  channel.onclose = () => { channels.delete(ch); post({ev: 'closed', ch}); };
  channel.onmessage = ({data}) => post(typeof data === 'string' ? {ev: 'message', ch, text: data} : {ev: 'message', ch, data: encode(data)});
  channel.onbufferedamountlow = () => post({ev: 'sent', ch, n: 0, buffered: channel.bufferedAmount});
};

const described = pc => pc.localDescription && {type: pc.localDescription.type, sdp: pc.localDescription.sdp};

const DO = {
  open({pc, config}) {
    const peer = new RTCPeerConnection(config);
    peers.set(pc, peer);
    const gathered = () => post({ev: 'gathering', pc, state: peer.iceGatheringState, local: described(peer)});
    peer.onicegatheringstatechange = gathered;
    peer.onicecandidate = gathered;
    peer.onconnectionstatechange = () => post({ev: 'state', pc, state: peer.connectionState});
    peer.ondatachannel = ({channel}) => {
      const ch = pc + ':' + channel.id;
      hook(ch, channel);
      post({ev: 'channel', pc, ch, state: channel.readyState});
    };
  },
  call({pc, name, arg, id}) {
    const peer = peers.get(pc);
    Promise.resolve()
      .then(() => peer[name](arg))
      .then(
        value => post({ev: 'reply', id, pc, value: value && {type: value.type, sdp: value.sdp}, local: described(peer)}),
        err => post({ev: 'reply', id, error: String(err && err.message || err)}));
  },
  channel({pc, ch, label}) { hook(ch, peers.get(pc).createDataChannel(label)); },
  low({ch, n}) { const channel = channels.get(ch); if (channel) channel.bufferedAmountLowThreshold = n; },
  send({ch, text, data}) {
    const channel = channels.get(ch);
    if (!channel || channel.readyState !== 'open') return;
    const what = data === undefined ? text : decode(data);
    channel.send(what);
    post({ev: 'sent', ch, n: what.length, buffered: channel.bufferedAmount});
  },
  close({pc}) { const peer = peers.get(pc); if (peer) { peers.delete(pc); peer.close(); } },
};

window.rtc = list => {
  for (const command of list) {
    try { DO[command.op](command); } catch (err) { post({ev: 'problem', op: command.op, text: String(err)}); }
  }
};
post({ev: 'ready'});
`;

/** Nothing can be loaded into it from anywhere. */
export const PAGE = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'">
<script>${SCRIPT}</script>`;
