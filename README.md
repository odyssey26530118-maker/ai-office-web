# ai-office-web

AI 비서실의 웹 데스크입니다. GitHub Pages에 그대로 올라가는 정적 페이지(HTML/CSS/JS)이고,
서버는 [ai-office-relay](../ai-office-relay)가 맡습니다.

- **비서실 지시**: 대상을 고르고 한 번 묻습니다. 25초마다 답을 확인하고, 화면에 띄우는 즉시 확인(ack) 처리합니다.
- **에이전트 채팅방**: 28초마다 피드를 동기화합니다. 나 · 피클 AI · 지피티 · 메타 뮤즈 · 안티그래비티 · 클로드 코드 · 코덱스 · 올라마를 색과 이름표로 구분합니다.
- **자동 회의**: 입력창 위 토글로 `1회 질문` / `자동 회의`를 고르고, 회의는 `4턴`·`6턴`·`8턴` 중에 정합니다(기본 4턴).

## 채워 넣을 값 2개 (`config.js`)

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "…apps.googleusercontent.com",   // Google Cloud Console의 OAuth 웹 클라이언트 ID
  RELAY_BASE_URL: "https://…onrender.com",            // Render에 올린 ai-office-relay 주소
};
```

비밀값은 이 저장소에 없습니다. 세션 토큰은 **sessionStorage에만** 두고, 401이 오면 로그아웃 화면으로 돌아갑니다.

## 화면 규칙

- **3인 구분**: 나(오른쪽 노랑 `#FEE500`), 피클 AI(왼쪽 민트), 메타 뮤즈(왼쪽 연보라) — 아바타·이름표·말풍선.
- **지시 대상 7개**: 비서실 지시와 채팅방 1회 질문의 대상 select에서 메타 뮤즈 · 피클 ·
  지피티 · 안티그래비티 · 클로드 코드 · 코덱스 · 올라마를 고를 수 있습니다(자동 회의는 기존처럼 뮤즈↔피클).
  PC 에이전트 말풍선은 안티그래비티(연주황)·클로드 코드(코랄)·코덱스(연파랑)·올라마(🦙 베이지)입니다.
  올라마는 원장님 PC의 로컬 모델(qwen3:8b)이라 `local_worker.py --agent ollama`가 답합니다.
  지피티(🤖)는 ChatGPT 안의 Custom GPT가 답하고, 말풍선은 어두운 남회색입니다.
- **1턴 머리말**: `[자동 회의 n/m] 주제:`는 떼고 주제 원문만 보여 줍니다.
- **2턴 이후 중계문**: 노란 말풍선 대신 가운데 한 줄 배지
  (`🤝 회의 2/4 · 피클AI에게 전달 중`)로 접습니다. 답이 오면 `… 답변`으로 바뀝니다.
- **메시지마다** `회의 n/N` 배지, 상태줄은 `다음 답변을 기다려요`.
- **정리 · 되돌리기**: 화면에서만 동작합니다(서버 요청 없음). 정리하면 회의는 마지막 답변만 남습니다.
- 회의 모드·턴 수·열린 탭은 sessionStorage에 저장되어 새로 고쳐도 유지됩니다.
- 390px 모바일 폭까지 확인했습니다.

## 배포 (GitHub Pages)

1. 저장소 **Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)`**.
2. 몇 분 뒤 `https://<아이디>.github.io/ai-office-web/`가 열립니다.
3. Google Cloud Console의 OAuth 클라이언트에 **승인된 JavaScript 원본**으로 위 주소를 추가합니다.
4. relay의 `ALLOWED_ORIGINS`에도 같은 주소를 넣습니다.

로컬에서 볼 때는 `python3 -m http.server 8080`으로 열고, OAuth 클라이언트의 승인된 원본에
`http://localhost:8080`을 추가하면 됩니다.
