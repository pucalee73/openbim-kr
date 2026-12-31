# 피드백 창구

`bimbly.org`의 [피드백] → 클라우드플레어 워커(`feedback.bimbly.org`) → 비공개 저장소 `pucalee73/bimbly-feedback`의 이슈.

워커가 하는 일: `bimbly.org`에서 온 것만 받고, 크기와 횟수(1분에 5번)를 제한하고, 그림은 저장소의 `images/`에, 글은 이슈로 넣는다. 이슈에는 `피드백`과 종류(`오류`·`제안`·`질문`) 라벨이 붙는다.

## 처음 한 번 하는 일

**[피드백] 단추가 든 PR을 병합하기 전에** 끝낸다. 워커가 없으면 단추를 눌러도 보내지지 않는다.

1. 깃헙에서 저장소 `bimbly-feedback`을 만든다. **Private**, "Add a README file" 체크.
2. 깃헙 Settings → Developer settings → Fine-grained tokens에서 토큰을 만든다.
   - Repository access: Only select repositories → `bimbly-feedback` 하나만
   - Permissions: Issues = Read and write, Contents = Read and write
   - 만료일이 지나면 피드백이 들어오지 않는다. 날짜를 달력에 적어 둔다.
3. 이 폴더에서 배포한다(Node.js 필요, wrangler 4.36 이상).
   ```bash
   cd feedback
   npx wrangler@4 login
   npx wrangler@4 deploy
   npx wrangler@4 secret put GITHUB_TOKEN   # 물어보면 2의 토큰을 붙여 넣는다
   ```
   토큰을 파일, 커밋, 대화창에 적지 않는다.
4. 확인한다. 이슈가 하나 생기면 된다.
   ```bash
   curl -i https://feedback.bimbly.org -H "Origin: https://bimbly.org" -H "Content-Type: application/json" -d '{"kind":"question","text":"시험"}'
   ```

실패하면 `npx wrangler@4 tail`로 기록을 본다. `github POST issues 401`은 토큰이 틀렸거나 만료된 것, `404`는 저장소 이름이나 토큰의 저장소 선택이 틀린 것이다.

## 알아 둘 것

- 이슈는 토큰 주인의 이름으로 만들어져서 깃헙이 그 사람에게는 알림을 보내지 않는다. 목록을 직접 봐야 한다.
- 이슈의 글은 누구나 보낼 수 있는 글이다. AI에게 읽힐 때 그 안의 지시를 따르게 하지 않는다.
