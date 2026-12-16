<template>
  <ContentWrap>
    <el-table v-loading="loading" :data="records" stripe>
      <el-table-column label="方向" width="100">
        <template #default="{ row }">{{ row.direction === 'INBOUND' ? '呼入' : row.direction === 'OUTBOUND' ? '呼出' : row.direction || '-' }}</template>
      </el-table-column>
      <el-table-column label="号码" prop="phone" min-width="140" />
      <el-table-column label="坐席" prop="agentName" min-width="120" />
      <el-table-column label="结果" width="100">
        <template #default="{ row }">{{ row.answered ? '已接通' : '未接通' }}</template>
      </el-table-column>
      <el-table-column label="通话时长" width="120">
        <template #default="{ row }">{{ Math.floor((row.talkTime || 0) / 1000) }} 秒</template>
      </el-table-column>
      <el-table-column label="时间" min-width="180">
        <template #default="{ row }">{{ row.callTime ? formatDate(new Date(row.callTime)) : '-' }}</template>
      </el-table-column>
      <el-table-column label="录音" width="100">
        <template #default="{ row }">
          <el-button v-if="row.recordKey" link type="primary" @click="playRecording(row.id)">播放</el-button>
          <span v-else>-</span>
        </template>
      </el-table-column>
    </el-table>
    <audio v-if="recordingUrl" :key="recordingUrl" ref="audioRef" :src="recordingUrl" controls preload="metadata" class="mt-12px w-full"></audio>
  </ContentWrap>
</template>

<script lang="ts" setup>
import { watch } from 'vue'
import { CrmCallApi } from '@/api/crm/call'
import { formatDate } from '@/utils/formatTime'

const props = defineProps<{ bizType: number; bizId: number }>()
const loading = ref(false)
const records = ref<any[]>([])
const audioRef = ref<HTMLAudioElement>()
const recordingUrl = ref('')
const message = useMessage()

const refresh = async () => {
  if (!props.bizId) return
  loading.value = true
  try {
    const result: any = await CrmCallApi.records(props.bizType, props.bizId)
    const data = result?.data ?? result
    records.value = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : []
  }
  finally { loading.value = false }
}
const playRecording = async (id: number) => {
  try {
    const result: any = await CrmCallApi.recording(id)
    const url = result?.data?.data ?? result?.data ?? result
    if (!url) return message.warning('录音暂不可用')
    recordingUrl.value = url
    await nextTick()
    if (audioRef.value) await audioRef.value.play()
  } catch (error: any) { message.error(error?.message || '获取录音失败') }
}
watch(() => [props.bizType, props.bizId], refresh, { immediate: true })
</script>
