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
      <el-table-column label="回访" width="110">
        <template #default="{ row }">
          <el-select :model-value="row.followUpStatus || 'pending'" size="small" @change="updateFollowUp(row, $event)">
            <el-option label="待回访" value="pending" disabled />
            <el-option label="处理中" value="processing" />
            <el-option label="已完成" value="completed" />
            <el-option label="失败" value="failed" />
          </el-select>
        </template>
      </el-table-column>
      <el-table-column label="AI 分析" width="110">
        <template #default="{ row }">
          <el-button v-if="row.recordKey && row.transcriptStatus !== 'processing'" link type="primary" @click="analyze(row)">
            {{ row.transcriptStatus === 'completed' ? '重新分析' : '生成' }}
          </el-button>
          <span v-else-if="row.transcriptStatus === 'processing'">处理中</span>
          <span v-else>-</span>
        </template>
      </el-table-column>
      <el-table-column label="摘要/转写" min-width="260">
        <template #default="{ row }">
          <div v-if="row.summary || row.transcript" class="text-left">
            <div v-if="row.summary"><b>摘要：</b>{{ row.summary }}</div>
            <el-popover v-if="row.transcript" placement="top" :width="480" trigger="click">
              <template #reference><el-button link type="primary">查看完整转写</el-button></template>
              <div class="max-h-360px overflow-auto whitespace-pre-wrap">{{ row.transcript }}</div>
            </el-popover>
          </div>
          <span v-else>{{ statusLabel(row.transcriptStatus) }}</span>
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
const statusLabel = (status?: string) => ({ pending: '待生成', processing: '处理中', failed: '生成失败' }[status || 'pending'] || '-')
const updateFollowUp = async (row: any, status: string) => {
  try {
    await CrmCallApi.updateFollowUpStatus(row.id, status)
    row.followUpStatus = status
    message.success('回访状态已更新')
  } catch (error: any) { message.error(error?.message || '更新回访状态失败') }
}
const analyze = async (row: any) => {
  row.transcriptStatus = 'processing'
  row.summaryStatus = 'processing'
  try {
    const result: any = await CrmCallApi.analyze(row.id)
    Object.assign(row, result?.data ?? result)
    message.success('AI 转写和摘要已生成')
  } catch (error: any) {
    row.transcriptStatus = 'failed'
    row.summaryStatus = 'failed'
    message.error(error?.message || 'AI 分析失败')
  }
}
watch(() => [props.bizType, props.bizId], refresh, { immediate: true })
</script>
