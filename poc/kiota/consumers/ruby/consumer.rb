require 'json'
require 'kotp_sdk'
fixture=JSON.parse(File.read(ENV.fetch('POC_FIXTURE')))
observations=[]
fixture['cases'].each do |item|
  client=KOtp::Client.new(fixture['fakeSecretKey'],base_url:ENV.fetch('POC_BASE_URL'),timeout_ms:item.fetch('timeoutMs',10000))
  options={headers:{'X-Poc-Case'=>item['id']}}
  observation={'id'=>item['id']}
  begin
    observation['response']=case item['operation']
    when 'issue' then client.issue(item['request'],**options,retry503:item['explicitRetry']==true)
    when 'textIssue' then client.text_issue(item['request'],**options)
    when 'textVerify' then client.text_verify(item['request'],**options)
    when 'onceIssue' then client.once_issue(item['request'],**options)
    when 'onceConfirm' then client.once_confirm(item['request'],**options)
    when 'verify' then client.verify(item['request'],**options)
    when 'status' then client.status(item['query']['issueId'],**options)
    when 'issues' then client.issues(item['query'],**options)
    when 'issueDetail' then client.issue_detail(item['pathValue'],**options)
    when 'creditLedger' then client.credit_ledger(item['query'],**options)
    when 'balance' then client.balance(**options)
    when 'templates' then client.templates(**options)
    when 'templateDetail' then client.template_detail(item['pathValue'],**options)
    else raise 'Unknown fixture operation'
    end
  rescue KOtp::ApiError => error
    observation.merge!('response'=>error.envelope,'status'=>error.status,'headers'=>error.headers,'requestId'=>error.request_id,'retryAfterMs'=>error.retry_after_ms)
  rescue KOtp::TransportError => error
    observation['outcome']=error.outcome
  rescue ArgumentError
    observation['outcome']='configuration_error'
  end
  observations << observation
end
File.write(ENV.fetch('POC_WIRE_RESULT'),JSON.generate(observations))
