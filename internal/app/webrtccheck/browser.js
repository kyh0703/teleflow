import { SipCall, openSIPWebSocket, runGatewaySIP } from './sip.js';

const origin = new URL(location.href);
const callID = origin.pathname.split('/')[1];
const socketURL = document.querySelector('meta[name=sip-wss]').content;
const status = document.querySelector('#status');
const pcmu = 'audio/pcmu';
const browserToneHz = 550;
const diagoToneHz = 900;

async function check() {
  let stage = 'secure context';
  let leg;
  let socket;
  try {
    if (!isSecureContext || origin.protocol !== 'https:' || origin.hostname !== '127.0.0.1') {
      throw new Error('expected loopback HTTPS secure context');
    }

    stage = 'SIP WSS upgrade';
    socket = new WebSocket(socketURL, 'sip');
    await openSIPWebSocket(socket);
    const call = new SipCall(socket, callID);

    stage = 'synthetic audio setup';
    leg = createLeg(browserToneHz, { iceServers: [] });
    const { pc } = leg;
    await leg.start();
    stage = 'local PCMU offer';
    await pc.setLocalDescription(await pc.createOffer());
    stage = 'same-host ICE gathering';
    await waitFor('complete ICE gathering', () => pc.iceGatheringState === 'complete', 5000);
    const allowed = document.querySelector('meta[name=media-addresses]').content.split(' ');
    const { address, offer } = selectOfferCandidate(pc.localDescription.sdp, allowed);

    stage = 'SIP INVITE/200/ACK and Diago SDP';
    const answer = await call.invite(offer);
    await pc.setRemoteDescription({ type: 'answer', sdp: validateAnswerCandidate(answer, address) });

    stage = 'ICE and DTLS-SRTP connection';
    await waitFor('connected ICE and DTLS-SRTP', () => {
      if (pc.connectionState === 'failed') throw new Error(`connection failed (ICE: ${pc.iceConnectionState})`);
      return pc.connectionState === 'connected';
    }, 7000);

    stage = `receiving the Diago ${diagoToneHz} Hz tone`;
    const remoteTone = await leg.detect(diagoToneHz);
    const stats = await readTransportEvidence(pc);

    stage = 'SIP BYE/200';
    const byeStatus = await call.bye();
    return {
      browser: navigator.userAgent,
      subprotocol: socket.protocol,
      inviteStatus: 200,
      byeStatus,
      ...stats,
      receivedToneHz: diagoToneHz,
      toneRatio: remoteTone,
    };
  } catch {
    return { errorStage: stage };
  } finally {
    socket?.close();
    await leg?.close();
  }
}

function createLeg(frequency, options) {
  const pc = new RTCPeerConnection(options);
  const audio = new AudioContext();
  const oscillator = audio.createOscillator();
  const playback = document.createElement('audio');
  const analyser = audio.createAnalyser();
  let playbackError;
  return {
    pc,
    async start() {
      const outbound = audio.createMediaStreamDestination();
      const sourceGain = audio.createGain();
      sourceGain.gain.value = 0.25;
      oscillator.frequency.value = frequency;
      oscillator.connect(sourceGain).connect(outbound);
      oscillator.start();
      await audio.resume();
      analyser.fftSize = 4096;
      const silent = audio.createGain();
      silent.gain.value = 0;
      analyser.connect(silent).connect(audio.destination);
      playback.muted = true;
      pc.addEventListener('track', ({ track }) => {
        const stream = new MediaStream([track]);
        audio.createMediaStreamSource(stream).connect(analyser);
        playback.srcObject = stream;
        playback.play().catch((error) => { playbackError = error; });
      }, { once: true });
      const sender = pc.addTrack(outbound.stream.getAudioTracks()[0], outbound.stream);
      const transceiver = pc.getTransceivers().find(t => t.sender === sender);
      const codecs = RTCRtpSender.getCapabilities('audio').codecs.filter(isPCMU);
      if (codecs.length !== 1) throw new Error('PCMU/8000 unavailable');
      transceiver.setCodecPreferences(codecs);
    },
    detect: hz => receiveTone(analyser, audio.sampleRate, hz, () => playbackError),
    async close() {
      playback.pause();
      pc.close();
      await audio.close();
    },
  };
}

async function relayDescription(pc, description) {
  await pc.setLocalDescription(description);
  await waitFor('TURN gathering', () => pc.iceGatheringState === 'complete', 8000);
  const sdp = pc.localDescription.sdp;
  const candidates = sdp.split('\r\n').filter(line => line.startsWith('a=candidate:'));
  if (!candidates.length || candidates.some(line => !/\btyp relay\b/.test(line))) {
    throw new Error('relay candidate unavailable');
  }
  return sdp;
}

async function checkGateway() {
  let stage = 'config';
  let caller;
  let callee;
  let mediaFailure;
  const setStage = name => { stage = name; };
  try {
    const response = await fetch('config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!response.ok) throw new Error('gateway configuration unavailable');
    const config = await response.json();
    const options = {
      iceTransportPolicy: 'relay',
      iceServers: [{ urls: config.turnUrl, username: config.turnUsername, credential: config.turnPassword }],
    };
    setStage('media');
    caller = createLeg(browserToneHz, options);
    callee = createLeg(diagoToneHz, options);
    await Promise.all([caller.start(), callee.start()]);
    const legs = [caller, callee];
    let measurements;
    async function measure(leg, expectedHz, direction) {
      try {
        const toneRatio = await leg.detect(expectedHz);
        const stats = await readTransportEvidence(leg.pc, true);
        return { ...stats, receivedToneHz: expectedHz, toneRatio };
      } catch (error) {
        mediaFailure ??= error.message === 'relay not selected' ? 'relay' : direction;
        throw error;
      }
    }
    const media = {
      async offer() {
        setStage('turn');
        return relayDescription(caller.pc, await caller.pc.createOffer());
      },
      async answer(sdp) {
        setStage('answer');
        await callee.pc.setRemoteDescription({ type: 'offer', sdp });
        setStage('turn');
        return relayDescription(callee.pc, await callee.pc.createAnswer());
      },
      async accept(sdp) {
        setStage('answer');
        await caller.pc.setRemoteDescription({ type: 'answer', sdp });
      },
      async verify() {
        setStage('dtls');
        await waitFor('gateway DTLS-SRTP', () => {
          if (legs.some(leg => leg.pc.connectionState === 'failed')) throw new Error('ICE or DTLS failed');
          return legs.every(leg => leg.pc.connectionState === 'connected');
        }, 9000);
        setStage('media');
        measurements = await Promise.all([
          measure(caller, diagoToneHz, 'caller-tone'),
          measure(callee, browserToneHz, 'callee-tone'),
        ]);
      },
    };
    const signaling = await runGatewaySIP(config, media, setStage);
    return {
      subprotocol: signaling.subprotocol,
      gateway: {
        caller: { ...signaling.caller, ...measurements[0] },
        callee: { ...signaling.callee, ...measurements[1] },
      },
    };
  } catch {
    return { errorStage: mediaFailure ?? stage };
  } finally {
    await Promise.allSettled([caller?.close(), callee?.close()]);
  }
}

function parseCandidate(line) {
  if (!line.startsWith('a=candidate:')) return null;
  const [, component, protocol, , address, , typeAttribute, type] = line.split(/\s+/);
  const hostUDP = component === '1' && protocol.toLowerCase() === 'udp' &&
    typeAttribute === 'typ' && type === 'host';
  return { line, address, hostUDP };
}

function selectOfferCandidate(sdp, allowed) {
  const lines = sdp.split('\r\n');
  const candidates = lines.map(parseCandidate).filter(Boolean);
  for (const address of allowed) {
    const selected = candidates.find((candidate) => candidate.hostUDP && candidate.address === address);
    if (selected) {
      const offer = lines.filter((line) => !line.startsWith('a=candidate:') || line === selected.line).join('\r\n');
      return { address, offer };
    }
  }
  throw new Error('no allowlisted same-host IPv4 host UDP candidate');
}

function validateAnswerCandidate(sdp, address) {
  const lines = sdp.split('\r\n');
  const candidates = lines.map(parseCandidate).filter(Boolean);
  if (candidates.length !== 1 || !candidates[0].hostUDP || candidates[0].address !== address ||
      lines.some((line) => line.startsWith('c=') && line !== `c=IN IP4 ${address}`)) {
    throw new Error('Diago SDP did not use the selected same-host IPv4 address');
  }
  return sdp;
}

function isPCMU(codec) {
  return codec?.mimeType.toLowerCase() === pcmu && codec.clockRate === 8000;
}

async function readTransportEvidence(pc, requireRelay = false) {
  const stats = await pc.getStats();
  const records = [...stats.values()];
  const transport = records.find(({ type }) => type === 'transport');
  const selectedPair = stats.get(transport?.selectedCandidatePairId);
  const local = stats.get(selectedPair?.localCandidateId);
  const remote = stats.get(selectedPair?.remoteCandidateId);
  if (transport?.dtlsState !== 'connected' || selectedPair?.state !== 'succeeded' ||
      local?.protocol !== 'udp' || remote?.protocol !== 'udp') {
    throw new Error('no connected DTLS transport with a selected UDP ICE pair');
  }
  if (requireRelay && local.candidateType !== 'relay') throw new Error('relay not selected');
  const inbound = records.find(({ type, kind }) => type === 'inbound-rtp' && kind === 'audio');
  const outbound = records.find(({ type, kind }) => type === 'outbound-rtp' && kind === 'audio');
  if (!inbound?.packetsReceived || !outbound?.packetsSent || !isPCMU(stats.get(inbound.codecId)) ||
      !isPCMU(stats.get(outbound.codecId))) {
    throw new Error('missing PCMU RTP packets in one or both directions');
  }
  return {
    dtls: transport.dtlsState,
    ice: selectedPair.state,
    inboundPackets: inbound.packetsReceived,
    outboundPackets: outbound.packetsSent,
    ...(requireRelay ? { localCandidateType: local.candidateType, relayProtocol: local.relayProtocol } : {}),
  };
}

async function receiveTone(analyser, rate, frequency, playbackFailure) {
  const frame = new Float32Array(analyser.fftSize);
  const step = 2 * Math.PI * frequency / rate;
  const cosine = new Float32Array(frame.length);
  const sine = new Float32Array(frame.length);
  let cosineEnergy = 0;
  let sineEnergy = 0;
  let cross = 0;
  for (let i = 0; i < frame.length; i++) {
    const c = cosine[i] = Math.cos(step * i);
    const s = sine[i] = Math.sin(step * i);
    cosineEnergy += c * c;
    sineEnergy += s * s;
    cross += c * s;
  }
  const determinant = cosineEnergy * sineEnergy - cross * cross;
  let consecutive = 0;
  let ratio = 0;
  await waitFor('sustained decoded remote tone', () => {
    const error = playbackFailure();
    if (error) throw error;
    analyser.getFloatTimeDomainData(frame);
    let energy = 0;
    let real = 0;
    let imag = 0;
    for (let i = 0; i < frame.length; i++) {
      energy += frame[i] * frame[i];
      real += frame[i] * cosine[i];
      imag += frame[i] * sine[i];
    }
    const power = energy / frame.length;
    const projection = (sineEnergy * real ** 2 + cosineEnergy * imag ** 2 - 2 * cross * real * imag) / determinant;
    ratio = energy === 0 ? 0 : projection / energy;
    consecutive = power > 0.0001 && ratio > 0.65 ? consecutive + 1 : 0;
    return consecutive >= 3;
  }, 5000, Math.ceil(1000 * frame.length / rate));
  return Number(ratio.toFixed(3));
}

async function waitFor(description, condition, timeout, interval = 25) {
  const deadline = performance.now() + timeout;
  while (!condition()) {
    if (performance.now() >= deadline) throw new Error(`timed out waiting for ${description}`);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

const evidence = document.querySelector('meta[name=gateway]') ? await checkGateway() : await check();
status.textContent = JSON.stringify(evidence, null, 2);
await fetch(`${origin.pathname}result`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(evidence),
});
