# neuramark-backend
Future Updates (With GitHub)
Whenever you update your code:
On Windows:
powershellgit add .
git commit -m "Updated feature X"
git push

#ON EC2
cd ~/neuramark-backend
git pull
docker build -t neuramark-backend .
docker stop neuramark-backend
docker rm neuramark-backend
docker run -d --name neuramark-backend -p 3000:3000 --env-file .env --restart unless-stopped neuramark-backend
