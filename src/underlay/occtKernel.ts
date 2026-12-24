// 밑그림 Worker에서 쓰는 형상 커널 (모델용 Worker와 같은 wasm 파일을 쓴다)
import { OcctKernel } from 'occt-wasm';
import wasmUrl from 'occt-wasm/dist/occt-wasm.wasm?url';

let kernel: Promise<OcctKernel> | null = null;
export const occtKernel = (): Promise<OcctKernel> => (kernel ??= OcctKernel.init({ wasm: wasmUrl }));
