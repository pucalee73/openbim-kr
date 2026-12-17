// 스케치 세션: 모델 밖의 임시 편집 상태 (결정사항 2026-12-17)
//
// - 스케치 안의 조작(점 추가, 닫기, 꼭짓점 이동·입력, 삭제, 모두 지우기)은 모델을 바꾸지 않고
//   세션 상태만 바꾼다. 세션은 자체 실행 취소·다시 실행을 단계별로 가진다.
// - [완료] 때만 명령을 1회 실행한다. 전체 실행 취소 목록에는 그 명령 1단계만 남는다.
// - 완료 명령이 실패하면(인자 오류, 검증 실패) 세션은 열린 채로 남아 사용자가 고칠 수 있다.
// - [취소]하면 모델은 그대로다.
// 세션 상태 S는 변경 불가 값으로 다룬다(바꿀 때마다 새 값). 스케치 데이터는 작아서 단계마다 통째로 보관한다.
import type { CommandExecutor } from '../../commands/executor';
import { CommandError, type CommandCall, type CommandResult } from '../../commands/types';

export type SketchStatus = 'open' | 'finished' | 'cancelled';

export interface SketchStep<S> {
  readonly state: S;
  /** 세션 안 실행 취소 표시용 이름 (용어 사전 문구) */
  readonly label: string;
}

export interface SketchSessionOptions<S> {
  /** 완료 때 실행할 명령을 만든다. 상태가 덜 됐으면 CommandError를 던진다(예: 닫힌 루프 없음). */
  toCommand(state: S): CommandCall;
  /** 세션 안 실행 취소 단계 수 (기본 500) */
  historyLimit?: number;
}

export class SketchSession<S> {
  private readonly past: SketchStep<S>[] = [];
  private readonly future: SketchStep<S>[] = [];
  private current: S;
  private statusValue: SketchStatus = 'open';
  private readonly historyLimit: number;

  constructor(
    initial: S,
    private readonly options: SketchSessionOptions<S>,
  ) {
    this.current = initial;
    this.historyLimit = options.historyLimit ?? 500;
  }

  get state(): S {
    return this.current;
  }
  get status(): SketchStatus {
    return this.statusValue;
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  get undoLabel(): string | undefined {
    return this.past.at(-1)?.label;
  }
  get redoLabel(): string | undefined {
    return this.future.at(-1)?.label;
  }

  /** 스케치 조작 1단계. 다시 실행 목록은 비운다. */
  apply(label: string, next: S): void {
    this.assertOpen();
    if (Object.is(next, this.current)) return;
    this.past.push({ state: this.current, label });
    if (this.past.length > this.historyLimit) this.past.shift();
    this.future.length = 0;
    this.current = next;
  }

  undo(): boolean {
    this.assertOpen();
    const step = this.past.pop();
    if (!step) return false;
    this.future.push({ state: this.current, label: step.label });
    this.current = step.state;
    return true;
  }

  redo(): boolean {
    this.assertOpen();
    const step = this.future.pop();
    if (!step) return false;
    this.past.push({ state: this.current, label: step.label });
    this.current = step.state;
    return true;
  }

  /** [완료]: 명령 1회 실행. 성공하면 세션이 닫히고, 실패하면 열린 채로 결과를 돌려준다. */
  finish<R = unknown>(executor: CommandExecutor): CommandResult<R> {
    this.assertOpen();
    let call: CommandCall;
    try {
      call = this.options.toCommand(this.current);
    } catch (e) {
      if (e instanceof CommandError) return { ok: false, reason: 'rejected', code: e.code, message: e.message };
      throw e;
    }
    const result = executor.execute<R>(call);
    if (result.ok) this.close('finished');
    return result;
  }

  /** [취소]: 모델은 바꾸지 않는다. */
  cancel(): void {
    this.assertOpen();
    this.close('cancelled');
  }

  private close(status: SketchStatus) {
    this.statusValue = status;
    this.past.length = 0;
    this.future.length = 0;
  }

  private assertOpen() {
    if (this.statusValue !== 'open') throw new Error('이미 끝난 스케치 세션입니다');
  }
}
