import request from '@/config/axios'

export interface CrmCallDialReq { bizType: number; bizId: number; contactId?: number }
export interface CrmCallDialResp {
  phone: string
  agentKey: string
  token: string
  loginType: number
  workType: number
  callWsUrl?: string
  callHttpBase?: string
  sips?: string[]
  sipPwd?: string
  sipWsUrl?: string
  tenantId: number
  userId: number
  ownerUserId?: number
}

export const CrmCallApi = {
  dial: (data: CrmCallDialReq) => request.post<CrmCallDialResp>({ url: '/crm/call/dial', data }),
  records: (bizType: number, bizId: number) => request.get({ url: '/crm/call/records', params: { bizType, bizId } }),
  recording: (id: number) => request.get({ url: `/crm/call/recording/${id}` }),
  pendingFollowUps: () => request.get({ url: '/crm/call/follow-ups/pending' }),
  updateFollowUpStatus: (id: number, status: string) => request.put({ url: `/crm/call/records/${id}/follow-up-status`, params: { status } }),
  analyze: (id: number) => request.post({ url: `/crm/call/records/${id}/analyze` }),
  batch: (data: { name?: string; targets: Array<{ bizType: number; bizId: number; contactId?: number }> }) =>
    request.post<number[]>({ url: '/crm/call/batch', data })
}
