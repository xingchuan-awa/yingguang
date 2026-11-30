# 传到 GitHub

这个文件夹已经初始化成 git 仓库了，提交过一次（作者写的是 `yingguang`，你可以改）。

## 1. 先在 GitHub 上建一个空仓库

叫 `yingguang` 就行。**不要**勾选 README、.gitignore、License——这里都有，勾了会冲突。

## 2. 在手机上推上去

打开终端，逐条：

```
cd /sdcard/Download/dsh文件预览/萤光-工程
git remote add origin https://github.com/你的用户名/yingguang.git
git branch -M main
git push -u origin main
```

第一次推会让你登录。密码那一栏要填 **Personal Access Token**，不是账号密码。

拿 token：GitHub → 右上头像 → Settings → Developer settings →
Personal access tokens → Fine-grained tokens → Generate new token。
只给这一个仓库，权限勾 **Contents: Read and write**。

## 3. 把安装包放 Releases

APK 不放仓库（`.gitignore` 里排掉了），放 Releases 里更合适：
仓库页面右侧 → Releases → Draft a new release → 版本号写 `0.08`，附上 APK。

## 已经排除掉的东西

- `app/keystore.jks`　签名密钥。丢了就出不了能覆盖安装的包，也绝对不能传。
- `app/tools/r8.jar`　21M 的构建工具，自己出包时再放回去。
- `*.apk`、`build/`、`ai-config.json`

## 出包前的准备

```
# 把签名密钥和 R8 放回原处（它们在本机 /root/yingguang-build 里还有）
cp /root/yingguang-build/keystore.jks app/
mkdir -p app/tools && cp /root/yingguang-build/tools/r8.jar app/tools/
cd app && bash build.sh
```

注意：`build.sh` 里写着签名密码。密码和密钥文件是两回事——密钥没上传，光有密码签不出东西，但你知道就行。
