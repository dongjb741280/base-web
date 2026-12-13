<template>
  <div class="inline-flex items-center gap-8px">
    <el-button type="primary" :loading="loading" :disabled="!phone" @click="handleDial">
      <Icon icon="ep:phone" class="mr-4px" />拨打电话
    </el-button>
    <el-tag v-if="status" size="small">{{ status }}</el-tag>
  </div>
</template>

<script lang="ts" setup>
import { ref, onBeforeUnmount } from 'vue'
import { ElMessage } from 'element-plus'
import { CrmCallApi } from '@/api/crm/call'
import request from '@/config/axios'

const props = defineProps<{ bizType: number; bizId: number; contactId?: number; phone?: string }>()
const loading = ref(false)
const status = ref('')
let socket: WebSocket | undefined

const handleDial = async () => {
  loading.value = true
  try {
    const result = await CrmCallApi.dial({ bizType: props.bizType, bizId: props.bizId, contactId: props.contactId }) as any
    // Yudao APIs return CommonResult<T>; unwrap the payload before using it.
    if (result?.code !== undefined && result.code !== 0) {
      throw new Error(result.message || '获取拨号信息失败')
    }
    const data = result?.data ?? result
    if (!data?.phone) throw new Error('没有可拨打号码')
    const callBase = data.callHttpBase || import.meta.env.VITE_VOXAI_CALL_BASE || '/voxai-call'
    const token = data.token
    if (!token) throw new Error('坐席登录失败')
    if (data.callWsUrl) {
      socket = new WebSocket(`${data.callWsUrl}${data.callWsUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`)
      socket.onmessage = (event) => {
        try { const message = JSON.parse(event.data); status.value = message.callState || message.type || '' } catch {}
      }
    }
    const callPayload = {
      callType: 'OUTBOUNT_CALL',
      called: data.phone,
      followData: { crmBizType: props.bizType, crmBizId: props.bizId, crmContactId: props.contactId, crmUserId: data.userId, crmTenantId: data.tenantId }
    }
    console.log('[CRM拨号] 传给呼叫中心的参数:', {
      url: `${callBase}/cti/call/makeCall`,
      called: callPayload.called,
      payload: callPayload
    })
    const response = await request.post<any>({
      url: `${callBase}/cti/call/makeCall`,
      headers: { token },
      data: callPayload
    })
    if (response?.code !== 0) throw new Error(response?.message || '呼叫失败')
    status.value = 'CALLING'
  } catch (error: any) {
    ElMessage.error(error?.message || '拨号失败')
  } finally { loading.value = false }
}

onBeforeUnmount(() => { socket?.close() })
</script>
