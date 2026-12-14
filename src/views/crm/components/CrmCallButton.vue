<template>
  <div class="inline-flex items-center gap-8px">
    <audio ref="remoteAudioRef" autoplay playsinline></audio>
    <el-button type="primary" :loading="loading" :disabled="!phone || !ready || activeCall" @click="handleDial">
      <Icon icon="ep:phone" class="mr-4px" />拨打电话
    </el-button>
    <el-button v-if="ringing" type="success" @click="handleAnswer">接听</el-button>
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
import request from '@/config/axios'

const props = defineProps<{ bizType: number; bizId: number; contactId?: number; phone?: string }>()
const loading = ref(false)
const hangupLoading = ref(false)
const ready = ref(false)
const audioBlocked = ref(false)
const status = ref('')
const remoteAudioRef = ref<HTMLAudioElement>()
let socket: WebSocket | undefined
let sipUa: any
let sipSession: any
let dialData: CrmCallDialResp | undefined
let outgoing = false
let webSocketConnected = false
let sipRegistered = false

const ringing = computed(() => status.value === 'RINGING')
const activeCall = computed(() => ['CALLING', 'RINGING', 'TALKING'].includes(status.value))
const statusLabel = computed(() => ({ CONNECTING: '连接中', READY: '就绪', CALLING: '呼叫中', RINGING: '来电振铃', TALKING: '通话中' }[status.value] || status.value))
const statusType = computed<'success' | 'warning' | 'info'>(() => status.value === 'TALKING' ? 'success' : status.value === 'RINGING' ? 'warning' : 'info')
const updateReady = () => {
  ready.value = webSocketConnected && sipRegistered
  if (ready.value && !activeCall.value) status.value = 'READY'
}

const clearCall = () => {
  sipSession = undefined
  outgoing = false
  status.value = ready.value ? 'READY' : ''
  if (remoteAudioRef.value) remoteAudioRef.value.srcObject = null
}

const unlockAudio = async () => {
  const audio = remoteAudioRef.value
  if (!audio) return
  // Start playback inside the user's click gesture. The remote track arrives later.
  if (!audio.srcObject) audio.srcObject = new MediaStream()
  audio.muted = true
  try {
    await audio.play()
    audio.muted = false
    audioBlocked.value = false
  } catch (error) {
    audio.muted = false
    audioBlocked.value = true
    console.warn('[CRM通话] 浏览器未允许扬声器播放', error)
  }
}

const handleAnswer = () => {
  void unlockAudio()
  if (sipSession && !sipSession.isEstablished()) sipSession.answer({ mediaConstraints: { audio: true, video: false } })
  else socket?.send(JSON.stringify({ cmd: 'answer', time: Date.now() }))
  outgoing = false
}

const bindSession = (session: any, originator: string) => {
  sipSession = markRaw(session)
  session.on('peerconnection', ({ peerconnection }: any) => {
    const remoteStream = new MediaStream()
    peerconnection.addEventListener('track', (event: RTCTrackEvent) => {
      if (!remoteAudioRef.value || event.track.kind !== 'audio') return
      if (!remoteStream.getTracks().includes(event.track)) remoteStream.addTrack(event.track)
      remoteAudioRef.value.srcObject = event.streams[0] || remoteStream
      remoteAudioRef.value.muted = false
      void remoteAudioRef.value.play().then(() => {
        audioBlocked.value = false
      }).catch((error) => {
        audioBlocked.value = true
        console.warn('[CRM通话] 远端音频播放失败', error)
      })
    })
  })
  session.on('getusermediafailed', (error: any) => {
    ElMessage.error('无法访问麦克风，请检查浏览器麦克风权限和输入设备')
    console.error('[CRM通话] 麦克风访问失败', error)
  })
  session.on('accepted', () => { status.value = 'TALKING' })
  session.on('ended', clearCall)
  session.on('failed', clearCall)
  if (originator !== 'remote') return
  if (outgoing) handleAnswer()
  else status.value = 'RINGING'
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
    socket = new WebSocket(`${dialData.callWsUrl}${separator}token=${encodeURIComponent(dialData.token)}`)
    socket.onopen = () => {
      socket?.send(JSON.stringify({ cmd: 'login', time: Date.now(), loginType: dialData?.loginType, workType: dialData?.workType }))
      webSocketConnected = true
      updateReady()
    }
    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data)
        const nextState = message.callState || message.data?.callState
        if (nextState) status.value = nextState
        if (message.type === 'AFTER' || message.type === 'HANGUP') clearCall()
      } catch {}
    }
    socket.onclose = () => { webSocketConnected = false; updateReady(); if (!activeCall.value) status.value = '' }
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

const handleDial = async () => {
  void unlockAudio()
  loading.value = true
  try {
    if (!dialData) await connectPhone()
    const data = dialData
    if (!data?.phone) throw new Error('没有可拨打号码')
    if (!data.token) throw new Error('坐席登录失败')
    outgoing = true
    const callPayload = { callType: 'OUTBOUNT_CALL', called: data.phone, followData: { crmBizType: props.bizType, crmBizId: props.bizId, crmContactId: props.contactId, crmUserId: data.userId, crmTenantId: data.tenantId } }
    console.log('[CRM拨号] 传给呼叫中心的参数:', { url: `${data.callHttpBase}/cti/call/makeCall`, called: callPayload.called, payload: callPayload })
    // 呼叫中心成功响应的 data 为空，必须保留 code，避免误判失败并清除自动接听标记。
    const response = await request.postOriginal({ url: `${data.callHttpBase}/cti/call/makeCall`, headers: { token: data.token }, data: callPayload })
    if (response?.code !== 0) throw new Error(response?.message || '呼叫失败')
    if (!sipSession?.isEstablished()) status.value = 'CALLING'
  } catch (error: any) { outgoing = false; ElMessage.error(error?.message || '拨号失败') }
  finally { loading.value = false }
}

const handleHangup = async () => {
  hangupLoading.value = true
  try {
    if (!dialData?.token || !dialData.callHttpBase) throw new Error('呼叫中心连接已失效，请刷新页面后重试')
    await request.post({ url: `${dialData.callHttpBase}/cti/call/hangup`, headers: { token: dialData.token } })
    // Let the call service terminate the FreeSWITCH leg and notify JsSIP.
    // Sending SIP BYE first can clear the agent call cache before /hangup reads it.
  } catch (error: any) {
    ElMessage.error(error?.message || '挂断失败')
  } finally {
    // Keep the call/session state on failure so the user can retry. On success
    // JsSIP's ended/failed event clears the state after the server hangs up.
    hangupLoading.value = false
  }
}

watch(() => props.bizId, (bizId) => {
  if (bizId && !dialData) void connectPhone()
}, { immediate: true })
onBeforeUnmount(() => {
  if (sipSession) sipSession.terminate()
  if (sipUa) sipUa.stop()
  socket?.close()
  if (remoteAudioRef.value) remoteAudioRef.value.srcObject = null
})
</script>
