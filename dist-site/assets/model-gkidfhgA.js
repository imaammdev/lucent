var e=`// glTF: load a model, fit it to the floor.
import { createApp, loadGLTF, fitToGround } from 'lucent3d';

export default async function (el: HTMLElement) {
  const app = await createApp(el, {
    environment: 'sunset',
    camera: { position: [1.6, 1.3, 2.6], target: [0, 0.55, 0] },
    controls: { autoRotate: 10 },
  });
  const { scene } = await loadGLTF('/models/BoomBox.glb');
  app.add(fitToGround(scene, 1.6));
  return app;
}
`;export{e as default};