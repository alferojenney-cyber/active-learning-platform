# 主动学习实验平台

光谱数据的主动学习实验平台，支持分类与回归，可自由组合查询场景、采样策略、冷启动和半监督方法，并输出学习曲线、与随机挑样的统计比较、不同样本池和产地数的对照、组合比较、每轮挑中的样品。

在线使用：https://alferojenney-cyber.github.io/active-learning-platform/

网页版通过 Pyodide 在浏览器中运行 Python，计算全部在本机完成，数据不会上传。大实验可以用本地版：在网页的“本地版”页下载压缩包，解压后在 Windows 上双击 `启动平台.bat`，用本机 Python 计算，速度约为网页版的 3 到 4 倍，详见 `使用说明.txt`。

## 方法

1. 查询场景：池式、流式。
2. 采样策略：随机、最小置信度、最小间隔、熵、高斯过程方差、核心集（GSx）、典型聚类（TypiClust）、期望误差减少、期望梯度长度、期望模型变化（EMCM）、委员会查询，以及不确定性、多样性和密度的组合与改进贪婪采样（iGS）。
3. 冷启动：随机、K 均值聚类、典型样品、最远点。
4. 半监督：自训练、协同训练、标签传播。

## 开源组件

Tabler（MIT），Apache ECharts（Apache-2.0），Pyodide（MPL-2.0），scikit-activeml（BSD-3-Clause），scikit-learn（BSD-3-Clause）。各组件的许可文本在 `static/vendor` 和 `pyodide` 目录。

结果页的交互参考了 TensorFlow Playground、Aim、trackio、optuna-dashboard、HiPlot、Embedding Atlas、Active_Learning_Visualization_Demo 的做法，代码为自行编写。
