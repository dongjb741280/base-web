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
}

export const CrmCallApi = {
  dial: (data: CrmCallDialReq) => request.post<CrmCallDialResp>({ url: '/crm/call/dial', data }),
  records: (bizType: number, bizId: number) => request.get({ url: '/crm/call/records', params: { bizType, bizId } }),
  recording: (id: number) => request.get({ url: `/crm/call/recording/${id}` })
}
