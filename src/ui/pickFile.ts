// 파일 고르기 창 (파일 API가 없는 브라우저와 파일 링크). 취소하면 null
export function pickFile(accept: string, testId: string): Promise<File | null> {
  return new Promise((ok) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.hidden = true;
    input.dataset.testid = testId;
    const done = (f: File | null) => {
      input.remove();
      ok(f);
    };
    input.addEventListener('change', () => done(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => done(null));
    // 문서에 붙여 둔다: 떼어 둔 input은 창이 열린 사이에 메모리에서 정리되어 고른 파일이 오지 않을 수 있다
    document.querySelector(`input[data-testid="${testId}"]`)?.remove();
    document.body.append(input);
    input.click();
  });
}
