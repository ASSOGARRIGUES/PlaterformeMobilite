# Modèles de lecture de plaque (story 9.3)

Chargés dans le navigateur par `src/components/Vehicle/plateScan/plateEngine.ts`, avec `onnxruntime-web`.

| Fichier | Rôle | Origine |
|---|---|---|
| `yolo-v9-t-384-license-plates-end2end.q8.opt.onnx` | trouve la plaque dans l'image | release `assets` d'[open-image-models](https://github.com/ankandrew/open-image-models) |
| `cct_s_v2_global.q8.opt.onnx` | lit la plaque | release `arg-plates` de [fast-plate-ocr](https://github.com/ankandrew/fast-plate-ocr) |

Licence, pour information : code MIT pour les deux dépôts ; YOLOv9 vient d'un dépôt GPL-3.0.

SHA-256 :

```
56a6eb1d0de2c2b60ab1498cacf08a6a28740e7d528f216f9a9b93439e5534da  yolo-v9-t-384-license-plates-end2end.q8.opt.onnx
a4147bda86b5d111405fe831a8e07d97ddecbd0fc26429c6686a2140577d3d2e  cct_s_v2_global.q8.opt.onnx
```

Fabrication depuis le modèle d'origine `n + '.onnx'` (`onnx` 1.24.0, `onnxruntime` 1.32.0) :

```python
from onnxruntime.quantization import quantize_dynamic, QuantType
import onnxruntime as ort

# 1. Quantification 8 bits
quantize_dynamic(n + '.onnx', n + '.q8.onnx', weight_type=QuantType.QUInt8)
# 2. Optimisation à l'avance (chargée ensuite avec graphOptimizationLevel: 'disabled')
o = ort.SessionOptions()
o.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_EXTENDED
o.optimized_model_filepath = n + '.q8.opt.onnx'
ort.InferenceSession(n + '.q8.onnx', o, providers=['CPUExecutionProvider'])
```

Changer de modèle demande de refaire la mesure des lectures fausses : le seuil de confiance (`plateReading.ts`) en dépend.
