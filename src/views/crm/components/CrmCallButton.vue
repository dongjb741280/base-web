<template>
  <div class="inline-flex items-center gap-8px">
    <audio ref="remoteAudioRef" autoplay playsinline></audio>
    <audio ref="ringtoneAudioRef" :src="ringtoneUrl" loop preload="auto"></audio>
    <el-button type="primary" :loading="loading" :disabled="!phone || !ready || activeCall" @click="handleDial">
      <Icon icon="ep:phone" class="mr-4px" />拨打电话
    </el-button>
    <el-button v-if="ringing" type="success" @click="handleAnswer">接听</el-button>
    <el-button v-if="ringing && ringtoneBlocked" type="warning" @click="startRingtone">播放来电铃声</el-button>
    <el-button v-if="audioBlocked" type="warning" @click="unlockAudio">启用扬声器</el-button>
    <el-button v-if="activeCall" type="danger" :loading="hangupLoading" :disabled="hangupLoading" @click="handleHangup">挂断</el-button>
    <el-tag v-if="status" size="small" :type="statusType">{{ statusLabel }}</el-tag>
  </div>
</template>

<script lang="ts" setup>
import { computed, markRaw, onBeforeUnmount, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { UA, WebSocketInterface } from 'jssip'
import { CrmCallApi, type CrmCallDialResp } from '@/api/crm/call'
import ringtoneUrl from '@/assets/audio/response.mp3'

const props = defineProps<{ bizType: number; bizId: number; contactId?: number; phone?: string }>()
const loading = ref(false)
const hangupLoading = ref(false)
const ready = ref(false)
const audioBlocked = ref(false)
const ringtoneBlocked = ref(false)
const status = ref('')
const remoteAudioRef = ref<HTMLAudioElement>()
const ringtoneAudioRef = ref<HTMLAudioElement>()
let socket: WebSocket | undefined
let heartbeat: ReturnType<typeof setInterval> | undefined
let sipUa: any
let sipSession: any
let dialData: CrmCallDialResp | undefined
let outgoing = false
let inboundCall = false
let agentAvailable = false
let sipRegistered = false
const remoteStream = new MediaStream()
let audioPlayPromise: Promise<void> | undefined

const ringing = computed(() => ['RINGING', 'IN_CALL_RING'].includes(status.value))
const ringState = computed(() => ['RINGING', 'IN_CALL_RING', 'OUT_CALLER_RING', 'OUT_CALLED_RING'].includes(status.value))
const activeCall = computed(() => ['CALLING', 'RINGING', 'IN_CALL_RING', 'OUT_CALLER_RING', 'OUT_CALLED_RING', 'TALKING'].includes(status.value))
const statusLabel = computed(() => ({
  CONNECTING: '连接中',
  READY: '就绪',
  CALLING: '呼叫中',
  RINGING: '来电振铃',
  IN_CALL_RING: '来电振铃',
  OUT_CALLER_RING: '坐席振铃',
  OUT_CALLED_RING: '被叫振铃',
  TALKING: '通话中'
}[status.value] || status.value))
const statusType = computed<'success' | 'warning' | 'info'>(() => status.value === 'TALKING' ? 'success' : ringState.value ? 'warning' : 'info')
const updateReady = () => {
  ready.value = agentAvailable && sipRegistered
  if (ready.value && !activeCall.value) status.value = 'READY'
}

const clearCall = () => {
  stopRingtone()
  sipSession = undefined
  outgoing = false
  inboundCall = false
  status.value = ready.value ? 'READY' : ''
  remoteStream.getTracks().forEach((track) => remoteStream.removeTrack(track))
}

const stopRingtone = () => {
  const audio = ringtoneAudioRef.value
  if (!audio) return
  audio.pause()
  audio.currentTime = 0
  ringtoneBlocked.value = false
}

const startRingtone = async () => {
  const audio = ringtoneAudioRef.value
  if (!audio || !ringing.value) return
  audio.volume = 0.8
  try {
    await audio.play()
    ringtoneBlocked.value = false
  } catch (error) {
    ringtoneBlocked.value = true
    console.warn('[CRM通话] 浏览器阻止来电铃声自动播放', error)
  }
}

const unlockAudio = async () => {
  const audio = remoteAudioRef.value
  if (!audio) return
  // Keep srcObject stable. Replacing it while play() is pending makes Chrome
  // reject the previous request with AbortError.
  if (audio.srcObject !== remoteStream) audio.srcObject = remoteStream
  if (audioPlayPromise) return audioPlayPromise
  audio.muted = true
  audioPlayPromise = audio.play().then(() => {
    audio.muted = false
    audioBlocked.value = false
  }).catch((error: DOMException) => {
    audio.muted = false
    if (error.name === 'AbortError') return
    audioBlocked.value = true
    console.warn('[CRM通话] 浏览器未允许扬声器播放', error)
  }).finally(() => {
    audioPlayPromise = undefined
  })
  return audioPlayPromise
}

const handleAnswer = () => {
  stopRingtone()
  void unlockAudio()
  if (sipSession && !sipSession.isEstablished()) sipSession.answer({ mediaConstraints: { audio: true, video: false } })
  else socket?.send(JSON.stringify({ cmd: 'answer', time: Date.now() }))
}

const bindSession = (session: any, originator: string) => {
  sipSession = markRaw(session)
  session.on('peerconnection', ({ peerconnection }: any) => {
    peerconnection.addEventListener('track', (event: RTCTrackEvent) => {
      if (!remoteAudioRef.value || event.track.kind !== 'audio') return
      if (!remoteStream.getTracks().includes(event.track)) remoteStream.addTrack(event.track)
      if (remoteAudioRef.value.srcObject !== remoteStream) remoteAudioRef.value.srcObject = remoteStream
      remoteAudioRef.value.muted = false
      void unlockAudio()
    })
  })
  session.on('getusermediafailed', (error: any) => {
    ElMessage.error('无法访问麦克风，请检查浏览器麦克风权限和输入设备')
    console.error('[CRM通话] 麦克风访问失败', error)
  })
  session.on('accepted', () => { stopRingtone(); status.value = 'TALKING' })
  session.on('ended', clearCall)
  session.on('failed', clearCall)
  if (originator !== 'remote') return
  inboundCall = !outgoing
  if (outgoing) handleAnswer()
  else status.value = 'RINGING'
}

const stopHeartbeat = () => {
  clearInterval(heartbeat)
  heartbeat = undefined
}

const connectPhone = async () => {
  // 详情数据异步加载，非空断言不会在运行时保证业务 ID 已存在。
  if (!props.bizId) return
  status.value = 'CONNECTING'
  try {
    const result: any = await CrmCallApi.dial({ bizType: props.bizType, bizId: props.bizId, contactId: props.contactId })
    if (result?.code !== undefined && result.code !== 0) throw new Error(result.message || '获取坐席信息失败')
    dialData = result?.data ?? result
    if (!dialData?.token || !dialData.callWsUrl || !dialData.callHttpBase) throw new Error('坐席登录信息不完整')
    const separator = dialData.callWsUrl.includes('?') ? '&' : '?'
    const connection = new WebSocket(`${dialData.callWsUrl}${separator}token=${encodeURIComponent(dialData.token)}`)
    socket = connection
    connection.onopen = () => {
      socket?.send(JSON.stringify({ cmd: 'login', time: Date.now(), loginType: dialData?.loginType, workType: dialData?.workType }))
      stopHeartbeat()
      heartbeat = setInterval(() => {
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping', time: Date.now() }))
        }
      }, 15000)
    }
    connection.onmessage = async (event) => {
      try {
        const message = JSON.parse(event.data)
        if (message.type === 'login') {
          try {
            if (message.code !== 0) throw new Error(message.message || '坐席登录失败')
            // Allow manual dialing without making this CRM seat available for ACD.
            await ctiPost(dialData!, '/cti/agent/notReady')
            if (socket !== connection || connection.readyState !== WebSocket.OPEN) return
            agentAvailable = true
            updateReady()
          } catch (error: any) {
            if (socket === connection && connection.readyState === WebSocket.OPEN) {
              status.value = ''
              ElMessage.error(error.message || '设置坐席状态失败')
            }
          }
          return
        }
        const nextState = message.type || message.callState || message.data?.callState
        if (nextState && ['LOGIN', 'READY', 'CONNECTING', 'CALLING', 'OUT_CALL', 'RINGING', 'IN_CALL_RING', 'OUT_CALLER_RING', 'OUT_CALLED_RING', 'TALKING'].includes(nextState)) {
          status.value = nextState === 'OUT_CALL' ? 'CALLING' : nextState
        }
        if (nextState === 'AFTER' || nextState === 'HANGUP') clearCall()
      } catch {}
    }
    socket.onclose = () => {
      stopHeartbeat()
      agentAvailable = false
      updateReady()
      if (!activeCall.value) status.value = ''
    }
    const sip = dialData.sips?.[0]
    if (!sip || !dialData.sipPwd || !dialData.sipWsUrl) throw new Error('坐席 SIP 配置不完整')
    const sipHost = new URL(dialData.sipWsUrl).hostname
    sipUa = markRaw(new UA({ sockets: [new WebSocketInterface(dialData.sipWsUrl)], uri: `sip:${sip}@${sipHost}`, password: dialData.sipPwd, register: true, session_timers: false }))
    sipUa.on('newRTCSession', ({ session, originator }: any) => bindSession(session, originator))
    sipUa.on('registered', () => { sipRegistered = true; updateReady() })
    sipUa.on('unregistered', () => { sipRegistered = false; updateReady() })
    sipUa.on('registrationFailed', (event: any) => { sipRegistered = false; updateReady(); ElMessage.error(`软电话注册失败：${event.cause || '未知错误'}`) })
    sipUa.start()
  } catch (error: any) { ready.value = false; status.value = ''; ElMessage.error(error?.message || '软电话初始化失败') }
}

// 仅本地开发使用 Vite 同源代理，其他环境保留服务端下发的地址。
const callBase = (base: string) =>
  import.meta.env.DEV && /^http:\/\/(127\.0\.0\.1|localhost):7200\/voxai-call\/?$/.test(base)
    ? window.location.origin + '/voxai-call'
    : base

const ctiPost = async (data: CrmCallDialResp, path: string, payload?: object) => {
  const response = await fetch(`${callBase(data.callHttpBase)}${path}`, {
    method: 'POST',
    credentials: 'omit',
    headers: { token: data.token, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
    body: payload ? JSON.stringify(payload) : undefined
  })
  if (!response.ok) throw new Error(`呼叫中心请求失败（HTTP ${response.status}）`)
  const result = await response.json()
  if (result?.code !== 0) throw new Error(result?.message || result?.msg || '呼叫中心请求失败')
}

const handleDial = async () => {
  void unlockAudio()
  loading.value = true
  try {
    if (!dialData) await connectPhone()
    const data = dialData
    if (!data?.phone) throw new Error('没有可拨打号码')
    if (!data.token) throw new Error('坐席登录失败')
    outgoing = true
    // Temporary local routing for the internal SIP test extension. Other CRM
    // customer numbers continue through the normal outbound route.
    const callType = data.phone.replace(/\D/g, '') === '1002' ? 'INNER_CALL' : 'OUTBOUNT_CALL'
    const callPayload = { callType, called: data.phone, followData: { crmBizType: props.bizType, crmBizId: props.bizId, crmContactId: props.contactId, crmUserId: data.userId, crmOwnerUserId: data.ownerUserId, crmTenantId: data.tenantId } }
    await ctiPost(data, '/cti/call/makeCall', callPayload)
    if (!sipSession?.isEstablished()) status.value = 'CALLING'
  } catch (error: any) { outgoing = false; ElMessage.error(error?.message || '拨号失败') }
  finally { loading.value = false }
}

const handleHangup = async () => {
  hangupLoading.value = true
  try {
    if (inboundCall && sipSession) {
      sipSession.terminate()
      return
    }
    if (!dialData?.token || !dialData.callHttpBase) throw new Error('呼叫中心连接已失效，请刷新页面后重试')
    await ctiPost(dialData, '/cti/call/hangup')
    // Let the call service terminate the FreeSWITCH leg and notify JsSIP.
    // Sending SIP BYE first can clear the agent call cache before /hangup reads it.
  } catch (error: any) {
    const detail = error?.response?.data?.message || error?.response?.data?.msg || error?.message
    ElMessage.error(detail && detail !== 'error' ? `挂断失败：${detail}` : '挂断失败，请查看呼叫中心日志')
  } finally {
    // Keep the call/session state on failure so the user can retry. On success
    // JsSIP's ended/failed event clears the state after the server hangs up.
    hangupLoading.value = false
  }
}

watch(() => props.bizId, (bizId) => {
  if (bizId && !dialData) void connectPhone()
}, { immediate: true })
watch(ringing, (isRinging) => {
  if (isRinging) void startRingtone()
  else stopRingtone()
})
onBeforeUnmount(() => {
  stopRingtone()
  if (sipSession) sipSession.terminate()
  if (sipUa) sipUa.stop()
  stopHeartbeat()
  socket?.close()
  if (remoteAudioRef.value) remoteAudioRef.value.srcObject = null
})
</script>
