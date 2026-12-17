import {describe, expect, it} from 'vitest'
import {orderCodecs, tuneOpus} from '../src/lib/sdp'

const ANSWER = [
  'v=0',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111 63',
  'a=rtpmap:111 opus/48000/2',
  'a=fmtp:111 minptime=10;useinbandfec=1',
  'a=rtpmap:63 red/48000/2',
  'a=fmtp:63 111/111',
  ''
].join('\r\n')

describe('tuneOpus', () => {
  it('turns on stereo and sets the bitrate on the opus fmtp line', () => {
    const out = tuneOpus(ANSWER, {stereo: true, maxAverageBitrate: 160000})
    expect(out).toContain(
      'a=fmtp:111 minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=160000;usedtx=0'
    )
    // RED's own fmtp line is left alone.
    expect(out).toContain('a=fmtp:63 111/111')
    expect(out.split('\r\n')).toHaveLength(ANSWER.split('\r\n').length)
  })

  it('overrides existing values instead of duplicating them', () => {
    const sdp = 'a=rtpmap:96 opus/48000/2\na=fmtp:96 stereo=0;usedtx=1\n'
    const out = tuneOpus(sdp, {stereo: true, maxAverageBitrate: 128000})
    expect(out).toContain('a=fmtp:96 stereo=1;usedtx=0;sprop-stereo=1;maxaveragebitrate=128000;useinbandfec=1')
    expect(out.match(/stereo=/g)).toHaveLength(2) // stereo and sprop-stereo
  })

  it('adds an fmtp line when there is none', () => {
    const sdp = 'a=rtpmap:109 opus/48000/2\r\na=rtcp-fb:109 nack\r\n'
    const out = tuneOpus(sdp, {stereo: true, maxAverageBitrate: 96000})
    expect(out.split('\r\n')[1]).toMatch(/^a=fmtp:109 stereo=1;/)
  })

  it('leaves SDP without opus untouched', () => {
    const sdp = 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 VP8/90000\r\n'
    expect(tuneOpus(sdp, {stereo: true, maxAverageBitrate: 1})).toBe(sdp)
  })
})

describe('orderCodecs', () => {
  const codecs = [
    {mimeType: 'video/VP8'},
    {mimeType: 'video/rtx'},
    {mimeType: 'video/H264', sdpFmtpLine: 'profile-level-id=42e01f'},
    {mimeType: 'video/VP9'},
    {mimeType: 'video/H264', sdpFmtpLine: 'profile-level-id=640c1f'},
    {mimeType: 'video/ulpfec'}
  ]

  it('moves preferred codecs first and keeps the rest in order', () => {
    const out = orderCodecs(codecs, ['video/H264', 'video/VP9'])
    expect(out.map(c => c.mimeType)).toEqual([
      'video/H264',
      'video/H264',
      'video/VP9',
      'video/VP8',
      'video/rtx',
      'video/ulpfec'
    ])
    expect(out[0].sdpFmtpLine).toBe('profile-level-id=42e01f')
  })

  it('never drops a codec', () => {
    expect(orderCodecs(codecs, ['video/AV1'])).toHaveLength(codecs.length)
  })

  it('matches MIME types case-insensitively', () => {
    expect(orderCodecs(codecs, ['video/vp9'])[0].mimeType).toBe('video/VP9')
  })
})
