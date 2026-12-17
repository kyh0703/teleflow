const invalidEmail = '메일을 받을 수 있는 이메일 주소를 입력하세요.'
const oversizedFile = '64 KiB 이하의 라이선스 파일을 선택하세요.'

async function request(path, options) {
  try {
    const response = await fetch(path, {
      ...options,
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    })
    return { status: response.status, data: response.ok ? await response.json() : null }
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError || error.name === 'TimeoutError' || error.name === 'AbortError') {
      return null
    }
    throw error
  }
}

async function sendCode(input) {
  const response = await request('/api/v1/trials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: input.value.trim() }),
  })
  if (response?.status === 202 && response.data?.status === 'sent') {
    return {
      success: true,
      message: '활성화 코드를 보냈습니다. 받은편지함에 없으면 스팸함을 확인하세요.',
      nextLabel: '코드 다시 받기',
    }
  }
  switch (response?.status) {
    case 400:
      return { invalid: true, message: invalidEmail }
    case 429:
      return { message: '코드 요청이 너무 많습니다. 메일함을 확인한 뒤 잠시 후 다시 요청하세요.' }
    case 503:
      return { message: '지금은 메일을 보낼 수 없습니다. 잠시 후 다시 요청하세요.' }
    default:
      return { message: '전송 여부를 확인하지 못했습니다. 메일함과 인터넷 연결을 확인한 뒤 다시 요청하세요.' }
  }
}

function isReleaseDate(value) {
  if (typeof value !== 'string' || value.length !== 10) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

async function verifyLicense(input) {
  const file = input.files[0]
  if (!/\.tfl$/i.test(file.name) || file.size === 0) {
    return { invalid: true, message: '발급받은 .tfl 파일 원본을 선택하세요.' }
  }
  if (file.size > 65_536) return { invalid: true, message: oversizedFile }

  const response = await request('/api/v1/licenses/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  })
  const data = response?.data
  if (response?.status === 200 && data?.status === 'pro' && isReleaseDate(data.releaseDate)) {
    return { success: true, message: `${data.releaseDate} 출시 버전에 사용할 수 있는 Pro 라이선스입니다.` }
  }
  switch (response?.status) {
    case 413:
      return { invalid: true, message: oversizedFile }
    case 422:
      return { invalid: true, message: '이 버전에 유효한 라이선스가 아닙니다. 발급받은 원본과 적용 버전을 확인하세요.' }
    case 503:
      return { message: '지금은 서버에서 확인할 수 없습니다. 앱에서 오프라인으로 확인하거나 잠시 후 다시 시도하세요.' }
    default:
      return { message: '확인 결과를 받지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도하세요.' }
  }
}

function bindForm(id, pendingLabel, invalidMessage, submit) {
  const form = document.getElementById(id)
  const input = form.querySelector('input')
  const button = form.querySelector('button')
  const status = form.querySelector('[role="status"]')
  const initialLabel = button.textContent

  function showResult(result) {
    status.classList.toggle('success', Boolean(result.success))
    status.textContent = result.message
    if (result.nextLabel) button.textContent = result.nextLabel
    if (result.invalid) {
      input.setAttribute('aria-invalid', 'true')
      input.focus()
    }
  }

  input.addEventListener(input.type === 'file' ? 'change' : 'input', () => {
    status.textContent = ''
    input.removeAttribute('aria-invalid')
    button.textContent = initialLabel
  })

  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (button.disabled) return
    if (!input.validity.valid) {
      showResult({ invalid: true, message: invalidMessage })
      return
    }

    const label = button.textContent
    status.textContent = ''
    input.removeAttribute('aria-invalid')
    input.disabled = true
    button.disabled = true
    button.textContent = pendingLabel
    let result
    try {
      result = await submit(input)
    } finally {
      input.disabled = false
      button.disabled = false
      button.textContent = label
    }
    showResult(result)
  })
  button.disabled = false
}

async function loadRelease() {
  const response = await request('/api/v1/release')
  if (response?.status !== 200) return
  const { releaseDate, downloadUrl } = response.data ?? {}
  if (isReleaseDate(releaseDate)) {
    document.getElementById('release-version').textContent = `${releaseDate} 출시 버전`
  }
  if (typeof downloadUrl !== 'string' || !downloadUrl) return
  const url = URL.parse(downloadUrl)
  if (url?.protocol !== 'https:' || url.username || url.password) return
  const link = document.getElementById('download')
  link.href = url.href
  link.hidden = false
}

bindForm('trial-form', '보내는 중…', invalidEmail, sendCode)
bindForm('license-form', '확인하는 중…', '확인할 .tfl 파일을 선택하세요.', verifyLicense)
loadRelease()
